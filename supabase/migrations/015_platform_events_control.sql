-- New Horizon · 015: events and control (build spec phase 2, concept depth).
-- · EVT: an event's lifecycle (draft → announced → on sale → show days → closed → settled), announcing a draft, copying an
--   edition into a private draft for next year (site, ticket setup with waves, rules, plan steps, teams, people invited back).
-- · SITE: days with opening hours, areas with a safety capacity, gates in gate groups with a type; what each ticket type
--   grants (days, areas). Every event gets a default day, area and gate; Beach, Please! 2027 has its real map.
-- · GRP: nested teams with leads, tied to gates; leads manage their team from the pool.
-- · NTF: notifications with channels (in the app; push, SMS and email simulated), acknowledgement and escalation for
--   critical ones, broadcasts to a team with read receipts; approvals, alerts, assignments and new memberships notify.
-- · APR: approval policies per brand (Beach, Please!: a price change over 10% → the brand admin, 24 h, then the deputy or the
--   owner); TIX-2 is enforced in console_update_price (screen and assistant alike).
-- · RUL: the events that break their brand's rules, and recorded exceptions.
-- · PLAN: a step can be "in progress" or "blocked" and carries comments; teams add up to 200 steps.
-- Safe to re-run, in order after 014.

-- ================================================================ EVT: lifecycle and copies
alter table public.events add column if not exists announced_at timestamptz;
alter table public.events add column if not exists settled_at timestamptz;
alter table public.events add column if not exists copied_from uuid references public.events(id) on delete set null;

create or replace function public._lifecycle(e public.events)
returns text language sql stable as $$
  select case when e.settled_at is not null then 'settled'
    when e.draft then 'draft'
    when coalesce(e.ends_at, e.starts_at + interval '8 hours') < now() then 'closed'
    when e.starts_at <= now() then 'show'
    when e.golive_at <= now() then 'on_sale'
    else 'announced' end
$$;

-- ================================================================ SITE: days, areas, gates; what a ticket type grants
create table if not exists public.event_days (
  event_id uuid not null references public.events(id) on delete cascade,
  day_no int not null,
  day date not null,
  opens time not null default '16:00',
  closes time not null default '02:00',
  primary key (event_id, day_no)
);
create table if not exists public.event_areas (
  event_id uuid not null references public.events(id) on delete cascade,
  key text not null,
  name text not null,
  kind text not null default 'public' check (kind in ('public', 'premium', 'camping', 'restricted')),
  capacity int,
  sort int not null default 0,
  primary key (event_id, key)
);
create table if not exists public.event_gates (
  event_id uuid not null references public.events(id) on delete cascade,
  key text not null,
  name text not null,
  area_key text not null,
  group_key text not null,
  group_name text not null,
  kind text not null default 'fans' check (kind in ('fans', 'staff', 'vip', 'vehicles')),
  opens time, closes time,
  sort int not null default 0,
  primary key (event_id, key)
);
create table if not exists public.ticket_grants (
  type_id uuid primary key references public.ticket_types(id) on delete cascade,
  days int[],                       -- null: every day
  areas text[] not null default '{}'
);
alter table public.event_days enable row level security;
alter table public.event_areas enable row level security;
alter table public.event_gates enable row level security;
alter table public.ticket_grants enable row level security;

-- every event has at least one day, one area and one gate (a 250-seat night needs nothing more)
create or replace function public._site_default(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
declare e public.events; d0 date; d1 date; i int := 0;
begin
  select * into e from public.events where id = p_event;
  if e.id is null or exists (select 1 from public.event_days where event_id = e.id) then return; end if;
  d0 := coalesce((e.starts_at at time zone 'Europe/Bucharest')::date, current_date);
  d1 := greatest(d0, coalesce((e.ends_at at time zone 'Europe/Bucharest')::date, d0));
  while d0 + i <= d1 and i < 14 loop
    insert into public.event_days(event_id, day_no, day, opens, closes)
    values (e.id, i + 1, d0 + i, coalesce(((e.starts_at at time zone 'Europe/Bucharest') - interval '1 hour')::time, '18:00'), '02:00') on conflict do nothing;
    i := i + 1;
  end loop;
  insert into public.event_areas(event_id, key, name, kind, capacity) values (e.id, 'locatie', coalesce(split_part(e.venue, ',', 1), 'Locația'), 'public', null) on conflict do nothing;
  insert into public.event_gates(event_id, key, name, area_key, group_key, group_name, kind) values (e.id, 'intrare', 'Intrarea principală', 'locatie', 'principal', 'Intrarea', 'fans') on conflict do nothing;
end $$;
create or replace function public._site_on_event()
returns trigger language plpgsql security definer set search_path = public as $$
begin perform public._site_default(new.id); return new; end $$;
drop trigger if exists events_site_default on public.events;
create trigger events_site_default after insert on public.events for each row execute function public._site_on_event();

-- a new ticket type enters the event's first public area unless someone says otherwise
create or replace function public._grant_on_type()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.ticket_grants(type_id, days, areas)
  select new.id, null, array[a.key] from public.event_areas a where a.event_id = new.event_id order by (a.kind = 'public') desc, a.sort limit 1
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists ticket_types_grant on public.ticket_types;
create trigger ticket_types_grant after insert on public.ticket_types for each row execute function public._grant_on_type();

-- Beach, Please! 2027: five days, its areas and gates, what each pass grants
insert into public.event_days(event_id, day_no, day, opens, closes)
select e.id, d, date '2027-07-06' + d, '16:00', '04:00' from public.events e, generate_series(1, 5) d where e.slug = 'beach-please-2027' on conflict do nothing;
insert into public.event_areas(event_id, key, name, kind, capacity, sort)
select e.id, x.k, x.n, x.kind, x.cap, x.s from public.events e, (values
  ('festival', 'Zona festivalului', 'public', 120000, 0), ('golden', 'Golden Circle', 'premium', 8000, 1), ('vip', 'VIP', 'premium', 5000, 2),
  ('ultra', 'Ultra VIP', 'premium', 2000, 3), ('camping', 'Camping', 'camping', 8000, 4), ('backstage', 'Backstage', 'restricted', 600, 5),
  ('productie', 'Producție', 'restricted', 400, 6)) as x(k, n, kind, cap, s)
where e.slug = 'beach-please-2027' on conflict do nothing;
insert into public.event_gates(event_id, key, name, area_key, group_key, group_name, kind, opens, closes, sort)
select e.id, x.k, x.n, x.a, x.g, x.gn, x.kind, x.o::time, x.c::time, x.s from public.events e, (values
  ('n1', 'Nord 1', 'festival', 'nord', 'Porțile Nord', 'fans', '16:00', '04:00', 0), ('n2', 'Nord 2', 'festival', 'nord', 'Porțile Nord', 'fans', '16:00', '04:00', 1),
  ('n3', 'Nord 3', 'festival', 'nord', 'Porțile Nord', 'fans', '16:00', '04:00', 2), ('n4', 'Nord 4', 'festival', 'nord', 'Porțile Nord', 'fans', '18:00', '02:00', 3),
  ('s1', 'Sud 1', 'festival', 'sud', 'Porțile Sud', 'fans', '16:00', '04:00', 4), ('s2', 'Sud 2', 'festival', 'sud', 'Porțile Sud', 'fans', '16:00', '04:00', 5),
  ('s3', 'Sud 3', 'festival', 'sud', 'Porțile Sud', 'fans', '18:00', '02:00', 6), ('gc', 'Golden Circle', 'golden', 'interior', 'Porți interioare', 'fans', '16:00', '04:00', 7),
  ('vip', 'Intrarea VIP', 'vip', 'vip', 'VIP', 'vip', '16:00', '04:00', 8), ('camp', 'Camping', 'camping', 'camping', 'Camping', 'fans', '00:00', '23:59', 9),
  ('staff', 'Staff (Sud)', 'backstage', 'staff', 'Staff și producție', 'staff', '08:00', '06:00', 10), ('prod', 'Producție (vehicule)', 'productie', 'staff', 'Staff și producție', 'vehicles', '06:00', '12:00', 11)) as x(k, n, a, g, gn, kind, o, c, s)
where e.slug = 'beach-please-2027' on conflict do nothing;
insert into public.ticket_grants(type_id, days, areas)
select t.id, null, case t.name when 'Golden Circle' then '{festival,golden}'::text[] when 'VIP' then '{festival,vip}'::text[] when 'Ultra VIP' then '{festival,vip,ultra}'::text[]
  when 'Ultra VIP + Golden Circle' then '{festival,golden,vip,ultra}'::text[] when 'Camping Pass' then '{camping}'::text[] else '{festival}'::text[] end
from public.ticket_types t join public.events e on e.id = t.event_id where e.slug = 'beach-please-2027' on conflict do nothing;
-- every other event: its default site, and its ticket types into it
do $$ declare r record; begin for r in select id from public.events loop perform public._site_default(r.id); end loop; end $$;
insert into public.ticket_grants(type_id, days, areas)
select t.id, null, array[(select a.key from public.event_areas a where a.event_id = t.event_id order by a.sort limit 1)]
from public.ticket_types t where exists (select 1 from public.event_areas a where a.event_id = t.event_id) on conflict do nothing;

create or replace function public.console_site(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  return jsonb_build_object('ok', true, 'can_edit', public._runs_event(s, e.id) or public._is_brand_admin(s, e.brand_id),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('no', d.day_no, 'day', d.day, 'opens', to_char(d.opens, 'HH24:MI'), 'closes', to_char(d.closes, 'HH24:MI')) order by d.day_no), '[]'::jsonb)
      from public.event_days d where d.event_id = e.id),
    'areas', (select coalesce(jsonb_agg(jsonb_build_object('key', a.key, 'name', a.name, 'kind', a.kind, 'capacity', a.capacity,
        'gates', (select count(*) from public.event_gates g where g.event_id = e.id and g.area_key = a.key)) order by a.sort, a.name), '[]'::jsonb)
      from public.event_areas a where a.event_id = e.id),
    'gates', (select coalesce(jsonb_agg(jsonb_build_object('key', g.key, 'name', g.name, 'area', g.area_key, 'group', g.group_key, 'group_name', g.group_name,
        'kind', g.kind, 'opens', to_char(g.opens, 'HH24:MI'), 'closes', to_char(g.closes, 'HH24:MI')) order by g.sort, g.name), '[]'::jsonb)
      from public.event_gates g where g.event_id = e.id),
    'types', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'addon', t.addon, 'days', gr.days, 'areas', coalesce(gr.areas, '{}')) order by t.addon, t.sort), '[]'::jsonb)
      from public.ticket_types t left join public.ticket_grants gr on gr.type_id = t.id where t.event_id = e.id));
end $$;

-- add, change or remove a day, an area or a gate (who runs the event)
create or replace function public.console_site_save(p_session text, p_slug text, p_kind text, p_item jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; k text := lower(regexp_replace(coalesce(p_item->>'key', ''), '[^a-zA-Z0-9]+', '-', 'g')); rm boolean := coalesce((p_item->>'remove')::boolean, false);
  nm text := left(trim(coalesce(p_item->>'name', '')), 60); n int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not (public._runs_event(s, e.id) or public._is_brand_admin(s, e.brand_id)) then
    perform public._audit_ev(s.name, s.role, 'Încercare modificare hartă', e.name, 'denied', e.id, 'ecran');
    return public._err('permission_denied');
  end if;
  if p_kind = 'area' then
    if rm then
      if exists (select 1 from public.event_gates where event_id = e.id and area_key = k) then return public._err('bad_request'); end if;
      delete from public.event_areas where event_id = e.id and key = k;
    else
      if k = '' then k := lower(regexp_replace(nm, '[^a-zA-Z0-9]+', '-', 'g')); end if;
      if length(nm) < 2 or k = '' then return public._err('bad_request'); end if;
      insert into public.event_areas(event_id, key, name, kind, capacity, sort)
      values (e.id, k, nm, coalesce(nullif(p_item->>'kind', ''), 'public'), nullif(p_item->>'capacity', '')::int, (select coalesce(max(sort), 0) + 1 from public.event_areas where event_id = e.id))
      on conflict (event_id, key) do update set name = excluded.name, kind = excluded.kind, capacity = excluded.capacity;
    end if;
  elsif p_kind = 'gate' then
    if rm then delete from public.event_gates where event_id = e.id and key = k;
    else
      if k = '' then k := lower(regexp_replace(nm, '[^a-zA-Z0-9]+', '-', 'g')); end if;
      if length(nm) < 2 or not exists (select 1 from public.event_areas where event_id = e.id and key = p_item->>'area') then return public._err('bad_request'); end if;
      insert into public.event_gates(event_id, key, name, area_key, group_key, group_name, kind, sort)
      values (e.id, k, nm, p_item->>'area', coalesce(nullif(lower(regexp_replace(coalesce(p_item->>'group_name', ''), '[^a-zA-Z0-9]+', '-', 'g')), ''), k),
              coalesce(nullif(trim(p_item->>'group_name'), ''), nm), coalesce(nullif(p_item->>'kind', ''), 'fans'), (select coalesce(max(sort), 0) + 1 from public.event_gates where event_id = e.id))
      on conflict (event_id, key) do update set name = excluded.name, area_key = excluded.area_key, group_key = excluded.group_key, group_name = excluded.group_name, kind = excluded.kind;
    end if;
  elsif p_kind = 'day' then
    if rm then
      select count(*) into n from public.event_days where event_id = e.id;
      if n <= 1 then return public._err('bad_request'); end if;
      delete from public.event_days where event_id = e.id and day_no = (select max(day_no) from public.event_days where event_id = e.id);
    else
      insert into public.event_days(event_id, day_no, day, opens, closes)
      select e.id, coalesce(max(day_no), 0) + 1, coalesce(max(day), current_date) + 1, '16:00', '02:00' from public.event_days where event_id = e.id;
    end if;
  else return public._err('bad_request');
  end if;
  perform public._audit_ev(s.name, s.role, 'Harta evenimentului', e.name || ': ' || case p_kind when 'area' then 'zonă' when 'gate' then 'poartă' else 'zi' end
    || case when rm then ' scoasă' else ' salvată' end || coalesce(' · ' || nullif(nm, ''), ''), 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.console_type_grants(p_session text, p_type uuid, p_days int[], p_areas text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.ticket_types; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.ticket_types where id = p_type;
  if not found then return public._err('type_not_found'); end if;
  select * into e from public.events where id = t.event_id;
  if not public._runs_event(s, e.id) then return public._err('permission_denied'); end if;
  if coalesce(cardinality(p_areas), 0) = 0 or exists (select 1 from unnest(p_areas) a where not exists (select 1 from public.event_areas x where x.event_id = e.id and x.key = a)) then
    return public._err('bad_request');
  end if;
  insert into public.ticket_grants(type_id, days, areas) values (t.id, nullif(p_days, '{}'), p_areas)
  on conflict (type_id) do update set days = excluded.days, areas = excluded.areas;
  perform public._audit_ev(s.name, s.role, 'Acces pe bilet', e.name || ': ' || t.name || ' · zile ' || coalesce(array_to_string(nullif(p_days, '{}'), ', '), 'toate')
    || ' · zone ' || array_to_string(p_areas, ', '), 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ NTF: notifications, acknowledgement, escalation, broadcasts
alter table public.staff add column if not exists notif_prefs jsonb not null default '{}'::jsonb;
alter table public.staff_requests add column if not exists deadline timestamptz;
alter table public.staff_requests add column if not exists policy_id uuid;
alter table public.staff_requests add column if not exists escalated boolean not null default false;
alter table public.staff_requests add column if not exists acked_at timestamptz;
alter table public.staff_requests add column if not exists acked_by text;

create table if not exists public.broadcasts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references public.events(id) on delete cascade,
  team_id uuid,
  sent_by uuid references public.staff(id) on delete set null,
  sender text,
  body text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.staff(id) on delete cascade,
  kind text not null,                      -- approval · decided · alert · assignment · membership · credential · broadcast · escalation · deadline
  title text not null,
  body text,
  link text,
  event_id uuid references public.events(id) on delete cascade,
  critical boolean not null default false,
  channels text[] not null default '{app}',
  deliveries jsonb not null default '[]'::jsonb,
  request_id uuid,
  broadcast_id uuid references public.broadcasts(id) on delete cascade,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  ack_at timestamptz,
  escalated_at timestamptz
);
create index if not exists notifications_staff_idx on public.notifications(staff_id, created_at desc);
alter table public.notifications enable row level security;
alter table public.broadcasts enable row level security;

-- who gets what, on which channels: the app always; push for what needs action; SMS only for critical; email for decisions
-- and credentials. A person can turn push or email off per type; critical alerts go out anyway. Outside the app: simulated.
create or replace function public._notify(p_staff uuid, p_kind text, p_title text, p_body text, p_link text, p_event uuid, p_critical boolean default false,
  p_request uuid default null, p_broadcast uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare st public.staff; ch text[] := '{app}'; pref text; d jsonb := '[]'::jsonb; c text; nid uuid;
begin
  select * into st from public.staff where id = p_staff;
  if st.id is null or not st.active then return null; end if;
  pref := coalesce(st.notif_prefs->>p_kind, 'all');
  if p_kind in ('approval', 'alert', 'assignment', 'credential', 'broadcast', 'escalation', 'deadline') and (pref <> 'app' or p_critical) then ch := ch || '{push}'::text[]; end if;
  if p_kind in ('decided', 'credential', 'membership') and pref = 'all' then ch := ch || '{email}'::text[]; end if;
  if p_critical then ch := ch || '{sms}'::text[]; end if;
  foreach c in array ch loop
    d := d || jsonb_build_array(jsonb_build_object('ch', c, 'status', case when c = 'app' then 'livrat' else 'trimis (simulat)' end,
      'to', case c when 'sms' then st.phone when 'email' then st.email when 'push' then 'telefonul lui' else 'consolă' end));
  end loop;
  insert into public.notifications(staff_id, kind, title, body, link, event_id, critical, channels, deliveries, request_id, broadcast_id)
  values (st.id, p_kind, left(p_title, 140), left(p_body, 600), p_link, p_event, p_critical, ch, d, p_request, p_broadcast) returning id into nid;
  return nid;
end $$;

create or replace function public._requests_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare ev text; who text;
begin
  select name into ev from public.events where id = new.event_id;
  select split_part(name, ' ·', 1) into who from public.staff where id = new.requested_by;
  if tg_op = 'INSERT' then
    if new.kind = 'approval' and new.approver is not null then
      perform public._notify(new.approver, 'approval', 'Te așteaptă o aprobare de la ' || coalesce(who, '—'), coalesce(ev || ': ', '') || new.title
        || coalesce(' · termen ' || to_char(new.deadline at time zone 'Europe/Bucharest', 'DD.MM HH24:MI'), ''), '#/console', new.event_id, false, new.id);
    elsif new.kind = 'alert' and new.approver is not null then
      perform public._notify(new.approver, 'alert', 'Alertă de la poartă: ' || new.title, coalesce(ev || ' · ', '') || coalesce(who, '') || coalesce(' · ' || new.note, ''),
        '#/console', new.event_id, true, new.id);
    end if;
  elsif new.status is distinct from old.status and new.kind = 'approval' and new.status in ('approved', 'declined', 'failed') then
    perform public._notify(new.requested_by, 'decided', case new.status when 'approved' then 'Cerere aprobată' when 'declined' then 'Cerere refuzată' else 'Cererea nu s-a putut aplica' end,
      coalesce(ev || ': ', '') || new.title || coalesce(' · ' || split_part(new.decided_by, ' ·', 1), ''), '#/console', new.event_id, false, new.id);
  elsif new.approver is distinct from old.approver and new.status = 'open' and new.approver is not null and new.kind = 'approval' then
    perform public._notify(new.approver, 'escalation', 'Cerere escaladată la tine: termenul a trecut', coalesce(ev || ': ', '') || new.title, '#/console', new.event_id, false, new.id);
  end if;
  return new;
end $$;
drop trigger if exists staff_requests_notify on public.staff_requests;
create trigger staff_requests_notify after insert or update on public.staff_requests for each row execute function public._requests_notify();

create or replace function public._assign_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare ev text; ttl text;
begin
  if new.assignee is not null and (tg_op = 'INSERT' or new.assignee is distinct from old.assignee) then
    select name into ev from public.events where id = new.event_id;
    ttl := case when tg_table_name = 'event_steps' then (to_jsonb(new)->>'title') else (select x.title from public._plan_def() x where x.key = (to_jsonb(new)->>'key') limit 1) end;
    perform public._notify(new.assignee, 'assignment', 'Ți s-a dat un pas din plan', coalesce(ev || ': ', '') || coalesce(ttl, 'un pas'), '#/console', new.event_id);
  end if;
  return new;
end $$;
drop trigger if exists event_tasks_notify on public.event_tasks;
create trigger event_tasks_notify after insert or update of assignee on public.event_tasks for each row execute function public._assign_notify();
drop trigger if exists event_steps_notify on public.event_steps;
create trigger event_steps_notify after insert or update of assignee on public.event_steps for each row execute function public._assign_notify();

create or replace function public._membership_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public._notify(new.staff_id, 'membership', 'Ai fost adăugat la un eveniment', (select name from public.events where id = new.event_id)
    || coalesce(' · de ' || split_part(new.added_by, ' ·', 1), ''), '#/console', new.event_id);
  return new;
end $$;
drop trigger if exists event_staff_notify on public.event_staff;
create trigger event_staff_notify after insert on public.event_staff for each row execute function public._membership_notify();

-- escalation (run lazily whenever someone opens their notifications): a critical alert nobody acknowledged in 2 minutes goes
-- up one level; an approval past its deadline goes to the brand's deputy or the owner
create or replace function public._escalate_due()
returns void language plpgsql security definer set search_path = public as $$
declare n record; up uuid; r record;
begin
  for n in select x.*, st.reports_to, st.name as who from public.notifications x join public.staff st on st.id = x.staff_id
           where x.critical and x.ack_at is null and x.escalated_at is null and x.created_at < now() - interval '2 minutes' for update of x skip locked loop
    up := coalesce((select id from public.staff where id = n.reports_to and active), (select id from public.staff where role = 'owner' order by created_at limit 1));
    update public.notifications set escalated_at = now() where id = n.id;
    if up is not null and up <> n.staff_id then
      perform public._notify(up, 'escalation', 'Alertă neconfirmată de ' || split_part(n.who, ' ·', 1), n.title || coalesce(' · ' || n.body, ''), n.link, n.event_id, true, n.request_id);
      if n.request_id is not null then update public.staff_requests set approver = up, escalated = true where id = n.request_id and status = 'open' and kind = 'alert'; end if;
    end if;
  end loop;
  for r in select q.*, e.brand_id from public.staff_requests q left join public.events e on e.id = q.event_id
           where q.kind = 'approval' and q.status = 'open' and not q.escalated and q.deadline < now() for update of q skip locked loop
    -- the approver's deputy, unless the deputy asked for it; else the owner
    up := coalesce((select a.deputy_id from public.brand_admins a where a.brand_id = r.brand_id and a.staff_id = r.approver and a.deputy_id is not null and a.deputy_id <> r.requested_by),
                   (select id from public.staff where role = 'owner' order by created_at limit 1));
    if up is not null and up <> r.approver and up <> r.requested_by then
      update public.staff_requests set approver = up, escalated = true, deadline = now() + interval '24 hours' where id = r.id;
    else
      update public.staff_requests set escalated = true where id = r.id;
    end if;
  end loop;
end $$;

create or replace function public.console_notifications(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  perform public._escalate_due();
  return jsonb_build_object('ok', true, 'prefs', s.notif_prefs,
    'unread', (select count(*) from public.notifications where staff_id = s.id and read_at is null),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body, 'link', n.link, 'critical', n.critical,
        'channels', n.channels, 'deliveries', n.deliveries, 'at', n.created_at, 'read', n.read_at is not null, 'ack_at', n.ack_at, 'escalated_at', n.escalated_at,
        'event', (select name from public.events where id = n.event_id)) order by n.created_at desc), '[]'::jsonb)
      from (select * from public.notifications where staff_id = s.id order by created_at desc limit 60) n));
end $$;

create or replace function public.console_notif_read(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  update public.notifications set read_at = coalesce(read_at, now()) where staff_id = s.id and (p_id is null or id = p_id);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.console_notif_ack(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; n public.notifications;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  update public.notifications set ack_at = coalesce(ack_at, now()), read_at = coalesce(read_at, now()) where id = p_id and staff_id = s.id returning * into n;
  if n.id is null then return public._err('bad_request'); end if;
  if n.request_id is not null then
    update public.staff_requests set acked_at = coalesce(acked_at, now()), acked_by = coalesce(acked_by, s.name) where id = n.request_id;
  end if;
  perform public._audit_ev(s.name, s.role, 'Alertă preluată', n.title, 'allowed', n.event_id, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

-- per type: 'all' (every channel that applies), 'app' (only in the app); critical alerts go out anyway
create or replace function public.console_notif_prefs(p_session text, p_prefs jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; k text; v jsonb := '{}'::jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  for k in select jsonb_object_keys(coalesce(p_prefs, '{}'::jsonb)) loop
    if k in ('approval', 'decided', 'alert', 'assignment', 'membership', 'credential', 'broadcast', 'escalation') and p_prefs->>k in ('all', 'app') then
      v := v || jsonb_build_object(k, p_prefs->>k);
    end if;
  end loop;
  update public.staff set notif_prefs = v where id = s.id;
  return jsonb_build_object('ok', true, 'prefs', v);
end $$;

-- ================================================================ GRP: teams with leads, tied to gates
create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  parent_id uuid references public.teams(id) on delete cascade,
  name text not null,
  gates text[] not null default '{}',
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists public.team_members (
  team_id uuid not null references public.teams(id) on delete cascade,
  staff_id uuid not null references public.staff(id) on delete cascade,
  lead boolean not null default false,
  primary key (team_id, staff_id)
);
alter table public.teams enable row level security;
alter table public.team_members enable row level security;

do $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027'); sun uuid := (select id from public.events where slug = 'sunset-session');
  sec uuid; nord uuid; sud uuid; vip uuid; acc uuid; prod uuid; ta uuid; tb uuid; acs uuid;
  radu uuid := (select id from public.staff where pin = '202604'); bia uuid := (select id from public.staff where pin = '202605');
  elena uuid := (select id from public.staff where name like 'Elena%' order by created_at limit 1); paul uuid := (select id from public.staff where name like 'Paul%' order by created_at limit 1);
  vlad uuid := (select id from public.staff where name like 'Vlad%' order by created_at limit 1);
begin
  if bp is not null and not exists (select 1 from public.teams where event_id = bp) then
    insert into public.teams(event_id, name, sort) values (bp, 'Securitate și acces', 0) returning id into sec;
    insert into public.teams(event_id, parent_id, name, gates, sort) values (bp, sec, 'Porțile Nord', '{n1,n2,n3,n4}', 0) returning id into nord;
    insert into public.teams(event_id, parent_id, name, gates, sort) values (bp, nord, 'Tura A (12–18)', '{n1,n2,n3,n4}', 0) returning id into ta;
    insert into public.teams(event_id, parent_id, name, gates, sort) values (bp, nord, 'Tura B (18–02)', '{n1,n2,n3,n4}', 1) returning id into tb;
    insert into public.teams(event_id, parent_id, name, gates, sort) values (bp, sec, 'Porțile Sud', '{s1,s2,s3}', 1) returning id into sud;
    insert into public.teams(event_id, parent_id, name, gates, sort) values (bp, sec, 'Intrarea VIP', '{vip,gc}', 2) returning id into vip;
    insert into public.teams(event_id, name, gates, sort) values (bp, 'Acreditare', '{staff}', 1) returning id into acc;
    insert into public.teams(event_id, name, gates, sort) values (bp, 'Producție', '{prod}', 2) returning id into prod;
    insert into public.team_members(team_id, staff_id, lead)
    select x.t, x.s, x.l from (values (sec, radu, true), (nord, radu, true), (nord, elena, false), (ta, elena, false), (sud, paul, false), (acc, bia, true)) as x(t, s, l)
    where x.s is not null on conflict do nothing;
  end if;
  if sun is not null and not exists (select 1 from public.teams where event_id = sun) then
    insert into public.teams(event_id, name, gates) values (sun, 'Acces', '{intrare}') returning id into acs;
    insert into public.team_members(team_id, staff_id, lead) select acs, x.s, x.l from (values (radu, true), (vlad, false)) as x(s, l) where x.s is not null on conflict do nothing;
  end if;
end $$;

-- a team's leads, and the leads of every team above it, manage it
create or replace function public._leads_team(s public.staff, p_team uuid)
returns boolean language sql stable security definer set search_path = public as $$
  with recursive up as (select id, parent_id from public.teams where id = p_team union all select t.id, t.parent_id from public.teams t join up on t.id = up.parent_id)
  select exists (select 1 from public.team_members m join up on up.id = m.team_id where m.staff_id = s.id and m.lead)
$$;

create or replace function public.console_teams(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; run boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  run := public._runs_event(s, e.id) or public._is_brand_admin(s, e.brand_id);
  return jsonb_build_object('ok', true, 'can_edit', run,
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'parent', t.parent_id, 'name', t.name, 'gates', t.gates,
        'can_manage', run or public._leads_team(s, t.id),
        'members', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role, 'lead', m.lead, 'active', st.active) order by m.lead desc, st.name), '[]'::jsonb)
          from public.team_members m join public.staff st on st.id = m.staff_id where m.team_id = t.id),
        'broadcasts', (select coalesce(jsonb_agg(jsonb_build_object('body', b.body, 'by', b.sender, 'at', b.created_at,
            'sent', (select count(*) from public.notifications n where n.broadcast_id = b.id), 'read', (select count(*) from public.notifications n where n.broadcast_id = b.id and n.read_at is not null))
            order by b.created_at desc), '[]'::jsonb) from (select * from public.broadcasts where team_id = t.id order by created_at desc limit 3) b))
        order by t.sort, t.created_at), '[]'::jsonb) from public.teams t where t.event_id = e.id),
    'gates', (select coalesce(jsonb_agg(jsonb_build_object('key', g.key, 'name', g.name) order by g.sort), '[]'::jsonb) from public.event_gates g where g.event_id = e.id),
    'pool', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role,
        'teams', (select count(*) from public.team_members m join public.teams t on t.id = m.team_id where t.event_id = e.id and m.staff_id = st.id)) order by st.role, st.name), '[]'::jsonb)
      from public.event_staff es join public.staff st on st.id = es.staff_id where es.event_id = e.id and st.active and st.role in ('manager', 'ops', 'gate')));
end $$;

create or replace function public.console_team_save(p_session text, p_slug text, p_team jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; t public.teams; pid uuid := nullif(p_team->>'parent', '')::uuid; nm text := left(trim(coalesce(p_team->>'name', '')), 60); tid uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if nullif(p_team->>'id', '') is not null then select * into t from public.teams where id = (p_team->>'id')::uuid and event_id = e.id; if t.id is null then return public._err('bad_request'); end if; end if;
  if not (public._runs_event(s, e.id) or public._is_brand_admin(s, e.brand_id) or (t.id is not null and public._leads_team(s, t.id)) or (t.id is null and pid is not null and public._leads_team(s, pid))) then
    perform public._audit_ev(s.name, s.role, 'Încercare modificare echipă', e.name || ': ' || coalesce(nullif(nm, ''), t.name), 'denied', e.id, 'ecran');
    return public._err('permission_denied');
  end if;
  if coalesce((p_team->>'remove')::boolean, false) and t.id is not null then
    delete from public.teams where id = t.id;
    perform public._audit_ev(s.name, s.role, 'Echipă scoasă', e.name || ': ' || t.name, 'allowed', e.id, 'ecran');
    return jsonb_build_object('ok', true);
  end if;
  if length(nm) < 2 then return public._err('bad_request'); end if;
  if t.id is null then
    insert into public.teams(event_id, parent_id, name, gates, sort) values (e.id, pid, nm, coalesce(array(select jsonb_array_elements_text(p_team->'gates')), '{}'),
      (select coalesce(max(sort), 0) + 1 from public.teams where event_id = e.id)) returning id into tid;
  else
    update public.teams set name = nm, gates = coalesce(array(select jsonb_array_elements_text(p_team->'gates')), gates) where id = t.id;
    tid := t.id;
  end if;
  perform public._audit_ev(s.name, s.role, 'Echipă salvată', e.name || ': ' || nm, 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true, 'id', tid);
end $$;

-- add someone from the event's pool to a team (or take them out); leads manage their own teams (GRP-3)
create or replace function public.console_team_member(p_session text, p_team uuid, p_staff uuid, p_on boolean, p_lead boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.teams; e public.events; st public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.teams where id = p_team;
  if t.id is null then return public._err('bad_request'); end if;
  select * into e from public.events where id = t.event_id;
  select * into st from public.staff where id = p_staff;
  if not (public._runs_event(s, e.id) or public._is_brand_admin(s, e.brand_id) or public._leads_team(s, t.id)) then
    perform public._audit_ev(s.name, s.role, 'Încercare modificare echipă', e.name || ': ' || t.name, 'denied', e.id, 'ecran');
    return public._err('permission_denied');
  end if;
  if st.id is null or not exists (select 1 from public.event_staff es where es.event_id = e.id and es.staff_id = st.id) then return public._err('bad_request'); end if;
  if coalesce(p_lead, false) and not (public._runs_event(s, e.id) or public._is_brand_admin(s, e.brand_id)) then return public._err('permission_denied'); end if;
  if coalesce(p_on, true) then
    insert into public.team_members(team_id, staff_id, lead) values (t.id, st.id, coalesce(p_lead, false)) on conflict (team_id, staff_id) do update set lead = excluded.lead;
    perform public._notify(st.id, 'assignment', 'Ai fost pus în echipa ' || t.name, e.name, '#/console', e.id);
  else
    delete from public.team_members where team_id = t.id and staff_id = st.id;
  end if;
  perform public._audit_ev(s.name, s.role, case when coalesce(p_on, true) then 'Membru în echipă' else 'Membru scos din echipă' end,
    e.name || ': ' || t.name || ' · ' || split_part(st.name, ' ·', 1) || case when coalesce(p_lead, false) then ' (lider)' else '' end, 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

-- a message to a team and every team under it, with read receipts (NTF-4)
create or replace function public.console_broadcast(p_session text, p_team uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.teams; e public.events; bid uuid; n int := 0; m record; body text := left(trim(coalesce(p_body, '')), 400);
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.teams where id = p_team;
  if t.id is null or length(body) < 2 then return public._err('bad_request'); end if;
  select * into e from public.events where id = t.event_id;
  if not (public._runs_event(s, e.id) or public._is_brand_admin(s, e.brand_id) or public._leads_team(s, t.id)) then return public._err('permission_denied'); end if;
  insert into public.broadcasts(event_id, team_id, sent_by, sender, body) values (e.id, t.id, s.id, s.name, body) returning id into bid;
  for m in with recursive down as (select id from public.teams where id = t.id union all select x.id from public.teams x join down on x.parent_id = down.id)
           select distinct tm.staff_id from public.team_members tm join down on down.id = tm.team_id where tm.staff_id <> s.id loop
    perform public._notify(m.staff_id, 'broadcast', 'Mesaj pentru ' || t.name, split_part(s.name, ' ·', 1) || ': ' || body, '#/console/notificari', e.id, false, null, bid);
    n := n + 1;
  end loop;
  perform public._audit_ev(s.name, s.role, 'Mesaj de grup', e.name || ': ' || t.name || ' · ' || n || ' oameni', 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true, 'sent', n);
end $$;

-- ================================================================ APR: approval policies per brand
create table if not exists public.approval_policies (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands(id) on delete cascade,
  action text not null check (action in ('set_price', 'capacity', 'sale_mode', 'resale_rules', 'refund', 'finance_access', 'credentials_protected')),
  threshold numeric not null default 0,              -- percent for prices and capacity; 0 = every change
  approver_kind text not null default 'brand_admin',
  deadline_hours int not null default 24,
  active boolean not null default true,
  created_by text,
  created_at timestamptz not null default now(),
  unique (brand_id, action)
);
alter table public.approval_policies enable row level security;
insert into public.approval_policies(brand_id, action, threshold, deadline_hours, created_by)
select b.id, x.a, x.t, x.h, 'sistem' from public.brands b, (values ('set_price', 10, 24), ('resale_rules', 0, 24), ('sale_mode', 0, 48), ('credentials_protected', 0, 12)) as x(a, t, h)
where b.slug = 'beach-please' on conflict do nothing;

create or replace function public._policy_label(a text)
returns text language sql immutable as $$
  select case a when 'set_price' then 'Schimbare de preț' when 'capacity' then 'Schimbare de capacitate' when 'sale_mode' then 'Modul de vânzare'
    when 'resale_rules' then 'Plafonul de revânzare' when 'refund' then 'Rambursări' when 'finance_access' then 'Acces la finanțe'
    when 'credentials_protected' then 'Acreditări pentru zone protejate' else a end
$$;

create or replace function public.console_policies(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'gate' then return public._err('permission_denied'); end if;
  perform public._escalate_due();
  return jsonb_build_object('ok', true,
    'brands', (select coalesce(jsonb_agg(jsonb_build_object('slug', b.slug, 'name', b.name, 'can_edit', public._is_brand_admin(s, b.id),
        'approver', (select split_part(name, ' ·', 1) from public.staff where id = public._brand_approver(b.id)),
        'policies', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'action', p.action, 'label', public._policy_label(p.action), 'threshold', p.threshold,
            'deadline_hours', p.deadline_hours, 'active', p.active, 'enforced', p.action = 'set_price') order by p.created_at), '[]'::jsonb)
          from public.approval_policies p where p.brand_id = b.id),
        'open', (select coalesce(jsonb_agg(jsonb_build_object('title', q.title, 'event', e.name, 'from', split_part(rq.name, ' ·', 1), 'to', split_part(ap.name, ' ·', 1),
            'deadline', q.deadline, 'late', q.deadline < now(), 'escalated', q.escalated) order by q.created_at desc), '[]'::jsonb)
          from public.staff_requests q join public.events e on e.id = q.event_id left join public.staff rq on rq.id = q.requested_by left join public.staff ap on ap.id = q.approver
          where e.brand_id = b.id and q.kind = 'approval' and q.status = 'open' and public._sees_event(s, e.id))) order by b.created_at), '[]'::jsonb)
      from public.brands b where b.parent_id is not null));
end $$;

create or replace function public.console_policy_save(p_session text, p_policy jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; b public.brands; a text := p_policy->>'action'; th numeric; h int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into b from public.brands where slug = p_policy->>'brand' and parent_id is not null;
  if b.id is null or a is null then return public._err('bad_request'); end if;
  if not public._is_brand_admin(s, b.id) then
    perform public._audit_ev(s.name, s.role, 'Încercare modificare politică', b.name || ': ' || public._policy_label(a), 'denied', null, 'ecran');
    return public._err('permission_denied');
  end if;
  if coalesce((p_policy->>'remove')::boolean, false) then
    delete from public.approval_policies where brand_id = b.id and action = a;
  else
    begin th := coalesce(nullif(p_policy->>'threshold', '')::numeric, 0); h := coalesce(nullif(p_policy->>'deadline_hours', '')::int, 24);
    exception when others then return public._err('bad_request'); end;
    if th < 0 or th > 100 or h < 1 or h > 168 then return public._err('bad_request'); end if;
    insert into public.approval_policies(brand_id, action, threshold, deadline_hours, active, created_by)
    values (b.id, a, th, h, coalesce((p_policy->>'active')::boolean, true), s.name)
    on conflict (brand_id, action) do update set threshold = excluded.threshold, deadline_hours = excluded.deadline_hours, active = excluded.active;
  end if;
  perform public._audit_ev(s.name, s.role, 'Politică de aprobare', b.name || ': ' || public._policy_label(a)
    || case when coalesce((p_policy->>'remove')::boolean, false) then ' scoasă' else ' · peste ' || th || '% · termen ' || h || ' h' end, 'allowed', null, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ RUL: rule breaks and recorded exceptions
create table if not exists public.rule_exceptions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  rule text not null check (rule in ('resale_cap', 'max_per_person')),
  value text,
  reason text,
  approved_by text,
  created_at timestamptz not null default now(),
  unique (event_id, rule)
);
alter table public.rule_exceptions enable row level security;

create or replace function public.console_rule_breaks(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'gate' then return public._err('permission_denied'); end if;
  return jsonb_build_object('ok', true, 'items', (select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) from (
    select jsonb_build_object('slug', e.slug, 'name', e.name, 'brand', b.name, 'rule', 'resale_cap', 'value', e.resale_cap_pct::int, 'max', (r->>'resale_cap_max')::int,
      'can_align', public._runs_event(s, e.id), 'can_except', public._is_brand_admin(s, e.brand_id),
      'exception', (select jsonb_build_object('reason', x.reason, 'by', split_part(x.approved_by, ' ·', 1), 'at', x.created_at) from public.rule_exceptions x where x.event_id = e.id and x.rule = 'resale_cap')) as x
    from public.events e left join public.brands b on b.id = e.brand_id cross join lateral (select public._org_rules(e.id) as r) rr
    where not e.is_loadtest and public._sees_event(s, e.id) and e.resale_enabled and e.resale_cap_pct > (r->>'resale_cap_max')::int
    union all
    select jsonb_build_object('slug', e.slug, 'name', e.name, 'brand', b.name, 'rule', 'max_per_person', 'value', e.max_per_person, 'max', (r->>'max_per_person_max')::int,
      'can_align', false, 'can_except', public._is_brand_admin(s, e.brand_id),
      'exception', (select jsonb_build_object('reason', x.reason, 'by', split_part(x.approved_by, ' ·', 1), 'at', x.created_at) from public.rule_exceptions x where x.event_id = e.id and x.rule = 'max_per_person'))
    from public.events e left join public.brands b on b.id = e.brand_id cross join lateral (select public._org_rules(e.id) as r) rr
    where not e.is_loadtest and public._sees_event(s, e.id) and e.max_per_person > (r->>'max_per_person_max')::int) q(x)));
end $$;

create or replace function public.console_rule_exception(p_session text, p_slug text, p_rule text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; rs text := left(trim(coalesce(p_reason, '')), 300);
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if e.id is null or p_rule not in ('resale_cap', 'max_per_person') or length(rs) < 5 then return public._err('bad_request'); end if;
  if not public._is_brand_admin(s, e.brand_id) then
    perform public._audit_ev(s.name, s.role, 'Încercare excepție de la regulă', e.name, 'denied', e.id, 'ecran');
    return public._err('permission_denied');
  end if;
  insert into public.rule_exceptions(event_id, rule, value, reason, approved_by)
  values (e.id, p_rule, case p_rule when 'resale_cap' then e.resale_cap_pct::int::text else e.max_per_person::text end, rs, s.name)
  on conflict (event_id, rule) do update set value = excluded.value, reason = excluded.reason, approved_by = excluded.approved_by, created_at = now();
  perform public._audit_ev(s.name, s.role, 'Excepție de la regula brandului', e.name || ': ' || case p_rule when 'resale_cap' then 'plafon ' || e.resale_cap_pct::int || '%' else e.max_per_person || ' bilete de persoană' end
    || ' · ' || rs, 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ PLAN: in progress / blocked, comments
alter table public.event_tasks add column if not exists state text check (state is null or state in ('doing', 'blocked'));
alter table public.event_steps add column if not exists state text check (state is null or state in ('doing', 'blocked'));
create table if not exists public.step_comments (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  key text not null,
  staff_id uuid references public.staff(id) on delete set null,
  author text,
  body text not null,
  created_at timestamptz not null default now()
);
alter table public.step_comments enable row level security;

create or replace function public._plan_extra(p_event uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from (
    select k, jsonb_build_object('state', max(st), 'comments', coalesce((select jsonb_agg(jsonb_build_object('by', split_part(c.author, ' ·', 1), 'body', c.body, 'at', c.created_at) order by c.created_at)
        from public.step_comments c where c.event_id = p_event and c.key = k), '[]'::jsonb)) as v
    from (select t.key as k, t.state as st from public.event_tasks t where t.event_id = p_event
          union all select 'c-' || x.id, x.state from public.event_steps x where x.event_id = p_event
          union all select c.key, null from public.step_comments c where c.event_id = p_event) q
    group by k) z
$$;

create or replace function public.console_step_state(p_session text, p_slug text, p_key text, p_state text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; st text := nullif(p_state, ''); own record; c public.event_steps;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if st is not null and st not in ('doing', 'blocked') then return public._err('bad_request'); end if;
  if p_key like 'c-%' then
    select * into c from public.event_steps where id = substr(p_key, 3)::uuid and event_id = e.id;
    if c.id is null then return public._err('bad_request'); end if;
    if not (public._runs_event(s, e.id) or s.role = c.role or c.assignee = s.id or c.created_by_id = s.id) then return public._err('permission_denied'); end if;
    update public.event_steps set state = st where id = c.id;
  else
    if not exists (select 1 from public._plan_def() x where x.key = p_key) then return public._err('bad_request'); end if;
    if not (public._runs_event(s, e.id) or exists (select 1 from public._plan_def() x where x.key = p_key and (x.role = s.role or x.role_small = s.role))
            or exists (select 1 from public.event_tasks t where t.event_id = e.id and t.key = p_key and t.assignee = s.id)) then return public._err('permission_denied'); end if;
    insert into public.event_tasks as et (event_id, key, done, state, updated_at) values (e.id, p_key, false, st, now())
    on conflict (event_id, key) do update set state = st, updated_at = now();
  end if;
  perform public._audit_ev(s.name, s.role, 'Stare pas', e.name || ': ' || p_key || ' → ' || coalesce(case st when 'doing' then 'în lucru' else 'blocat' end, 'fără stare'), 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.console_step_comment(p_session text, p_slug text, p_key text, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; b text := left(trim(coalesce(p_body, '')), 500);
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if length(b) < 2 or length(coalesce(p_key, '')) < 2 then return public._err('bad_request'); end if;
  insert into public.step_comments(event_id, key, staff_id, author, body) values (e.id, p_key, s.id, s.name, b);
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ EVT: announce a draft, copy an edition
create or replace function public.console_event_state(p_session text, p_slug text, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not (public._runs_event(s, e.id) or public._is_brand_admin(s, e.brand_id)) then
    perform public._audit_ev(s.name, s.role, 'Încercare schimbare stadiu', e.name, 'denied', e.id, 'ecran');
    return public._err('permission_denied');
  end if;
  if p_action = 'announce' and e.draft then
    update public.events set draft = false, listed = true, announced_at = now() where id = e.id;
    perform public._audit_ev(s.name, s.role, 'Eveniment anunțat', e.name || ': pagina publică e deschisă; vânzarea pornește pe ' || to_char(e.golive_at at time zone 'Europe/Bucharest', 'DD.MM.YYYY HH24:MI'), 'allowed', e.id, 'ecran');
  elsif p_action = 'draft' and not e.draft then
    if exists (select 1 from public.ticket_types where event_id = e.id and (sold > 0 or held > 0)) then return public._err('has_sales'); end if;
    update public.events set draft = true, listed = false where id = e.id;
    perform public._audit_ev(s.name, s.role, 'Eveniment trecut în ciornă', e.name, 'allowed', e.id, 'ecran');
  else
    return public._err('bad_request');
  end if;
  return jsonb_build_object('ok', true, 'lifecycle', public._lifecycle((select x from public.events x where x.id = e.id)));
end $$;

-- next year's edition, as a private draft: site, ticket setup and waves, grants, brief, the team's steps, teams; last year's
-- people are invited back (their memberships, with new dates). No sales, personal data or credentials come along (EVT-6).
create or replace function public.console_event_copy(p_session text, p_slug text, p_name text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; e public.events; nid uuid; nm text; sl text; y int; tmap jsonb := '{}'::jsonb; t record; ntid uuid; nmap jsonb := '{}'::jsonb; tm record; nt uuid; np int := 0;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not (public._runs_event(s, e.id) or public._is_brand_admin(s, e.brand_id)) then
    perform public._audit_ev(s.name, s.role, 'Încercare copiere ediție', e.name, 'denied', e.id, 'ecran');
    return public._err('permission_denied');
  end if;
  y := extract(year from coalesce(e.starts_at, now()))::int;
  nm := coalesce(nullif(left(trim(coalesce(p_name, '')), 80), ''), case when e.name ~ '\d{4}' then regexp_replace(e.name, '\d{4}', (y + 1)::text) else e.name || ' ' || (y + 1) end);
  sl := trim(both '-' from regexp_replace(lower(nm), '[^a-z0-9]+', '-', 'g'));
  if exists (select 1 from public.events where slug = sl) then sl := left(sl, 40) || '-' || substr(encode(extensions.gen_random_bytes(3), 'hex'), 1, 4); end if;
  insert into public.events(slug, name, subtitle, venue, starts_at, ends_at, kind, accent, description, golive_at, admit_per_sec, admit_burst,
                            max_per_person, pow_difficulty, created_by, scale, requires_account, registration_required, resale_cap_pct, invite_budget,
                            brand_id, draft, listed, copied_from)
  values (sl, nm, e.subtitle, e.venue, e.starts_at + interval '1 year', e.ends_at + interval '1 year', e.kind, e.accent, e.description,
          greatest(now() + interval '30 days', coalesce(e.golive_at, now()) + interval '1 year'), e.admit_per_sec, e.admit_burst, e.max_per_person, e.pow_difficulty,
          s.name, e.scale, e.requires_account, e.registration_required, e.resale_cap_pct, e.invite_budget, e.brand_id, true, false, e.id)
  returning id into nid;
  -- the site replaces the default one the insert trigger created
  delete from public.event_days where event_id = nid; delete from public.event_gates where event_id = nid; delete from public.event_areas where event_id = nid;
  insert into public.event_days(event_id, day_no, day, opens, closes) select nid, day_no, (day + interval '1 year')::date, opens, closes from public.event_days where event_id = e.id;
  insert into public.event_areas(event_id, key, name, kind, capacity, sort) select nid, key, name, kind, capacity, sort from public.event_areas where event_id = e.id;
  insert into public.event_gates(event_id, key, name, area_key, group_key, group_name, kind, opens, closes, sort)
    select nid, key, name, area_key, group_key, group_name, kind, opens, closes, sort from public.event_gates where event_id = e.id;
  for t in select * from public.ticket_types where event_id = e.id order by sort loop
    insert into public.ticket_types(event_id, name, description, price, capacity, sort, addon)
    values (nid, t.name, t.description, coalesce((select w.price from public.price_waves w where w.ticket_type_id = t.id order by w.ord limit 1), t.price), t.capacity, t.sort, t.addon)
    returning id into ntid;
    delete from public.ticket_grants where type_id = ntid;
    insert into public.ticket_grants(type_id, days, areas) select ntid, days, areas from public.ticket_grants where type_id = t.id;
    insert into public.price_waves(ticket_type_id, ord, label, price, until_sold, until_on, until_at)
      select ntid, ord, label, price, until_sold, (until_on + interval '1 year')::date, until_at + interval '1 year' from public.price_waves where ticket_type_id = t.id;
  end loop;
  insert into public.event_briefs(event_id, audience, goals, priority, revenue_target, sellout_by, staff_budget, notes, updated_by)
    select nid, audience, goals, priority, revenue_target, (sellout_by + interval '1 year')::date, staff_budget, notes, s.name from public.event_briefs where event_id = e.id;
  insert into public.event_steps(event_id, title, why, role, phase, section, due_on, created_by, created_by_id)
    select nid, title, why, role, phase, section, (due_on + interval '1 year')::date, created_by, created_by_id from public.event_steps where event_id = e.id;
  for tm in select * from public.teams where event_id = e.id order by parent_id nulls first, sort loop
    insert into public.teams(event_id, parent_id, name, gates, sort) values (nid, (nmap->>(tm.parent_id::text))::uuid, tm.name, tm.gates, tm.sort) returning id into nt;
    nmap := nmap || jsonb_build_object(tm.id::text, nt);
  end loop;
  insert into public.event_staff(event_id, staff_id, added_by, starts_on, ends_on)
    select nid, es.staff_id, s.name, current_date, (e.ends_at + interval '1 year')::date + 1 from public.event_staff es join public.staff st on st.id = es.staff_id
    where es.event_id = e.id and st.active on conflict do nothing;
  get diagnostics np = row_count;
  insert into public.team_members(team_id, staff_id, lead)
    select (nmap->>(m.team_id::text))::uuid, m.staff_id, m.lead from public.team_members m join public.teams x on x.id = m.team_id
    where x.event_id = e.id and exists (select 1 from public.event_staff es where es.event_id = nid and es.staff_id = m.staff_id) on conflict do nothing;
  perform public._audit_ev(s.name, s.role, 'Ediție copiată', e.name || ' → ' || nm || ' (ciornă): hartă, bilete, valuri, brief, pași, echipe; ' || np || ' oameni invitați înapoi', 'allowed', nid, 'ecran');
  return jsonb_build_object('ok', true, 'slug', sl, 'name', nm, 'people', np);
end $$;

-- ---------------------------------------------------------------- console_event: from 013, patched in 015
create or replace function public.console_event(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; can jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  perform public._settle_due();
  can := public._event_can(s, e) || jsonb_build_object('brand_admin', public._is_brand_admin(s, e.brand_id),
    'site', public._sees_event(s, e.id), 'ops', s.role in ('owner', 'manager', 'ops') and public._sees_event(s, e.id));
  return jsonb_build_object('ok', true, 'server_now', now(),
    'me', jsonb_build_object('id', s.id, 'name', s.name, 'role', s.role, 'title', s.title),
    'can', can,
    'event', jsonb_build_object('slug', e.slug, 'name', e.name, 'subtitle', e.subtitle, 'venue', e.venue, 'kind', e.kind, 'accent', e.accent,
      'starts_at', e.starts_at, 'ends_at', e.ends_at, 'golive_at', e.golive_at, 'scale', public._scale(e),
      'status', public._event_status(e), 'max_per_person', e.max_per_person, 'description', e.description,
      'requires_account', e.requires_account, 'registration_required', e.registration_required, 'invite_budget', e.invite_budget,
      'draw_every_minutes', e.draw_every_minutes, 'last_draw_at', e.last_draw_at,
      'resale_enabled', e.resale_enabled, 'resale_cap_pct', e.resale_cap_pct, 'fee_org_pct', e.fee_org_pct, 'fee_platform_pct', e.fee_platform_pct,
      'created_by', e.created_by, 'draft', e.draft, 'lifecycle', public._lifecycle(e),
      'brand', (select jsonb_build_object('slug', b.slug, 'name', b.name) from public.brands b where b.id = e.brand_id), 'capacity', public._event_capacity(e.id), 'gate_needed', public._gate_needed(e)),
    'size', public._size_def(public._scale(e)),
    'team_plan', public._team_plan(e),
    'brief', public._brief_json(e.id),
    'rules', public._org_rules(e.id),
    'types', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'description', t.description, 'price', t.price,
        'capacity', t.capacity, 'sold', t.sold, 'held', t.held, 'addon', t.addon,
        'waves', public._waves_json(t.id), 'wave', public._wave_now(t.id, t.sold),
        'grants', (select jsonb_build_object('days', g.days, 'areas', g.areas, 'names', (select jsonb_agg(a.name order by a.sort) from public.event_areas a where a.event_id = t.event_id and a.key = any (g.areas)))
          from public.ticket_grants g where g.type_id = t.id)) order by t.addon, t.sort, t.price), '[]'::jsonb)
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
    'plan', public._plan(e), 'plan_extra', public._plan_extra(e.id),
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

-- ---------------------------------------------------------------- public_event: from 013, patched in 015
create or replace function public.public_event(p_slug text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e public.events;
begin
  select * into e from public.events where slug = p_slug;
  if not found or e.draft then return public._err('event_not_found'); end if;   -- a draft is private (015)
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

-- ---------------------------------------------------------------- console_update_price: from 013, patched in 015
create or replace function public.console_update_price(p_session text, p_type uuid, p_price int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.ticket_types; pol public.approval_policies; e public.events; apr uuid; rid uuid; pct numeric;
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
  -- the brand's approval policy (015): a change over the threshold goes to the brand's approver instead of applying
  select * into e from public.events where id = t.event_id;
  pct := case when t.price > 0 then abs(p_price - t.price) * 100.0 / t.price else 100 end;
  select * into pol from public.approval_policies p where p.brand_id = e.brand_id and p.action = 'set_price' and p.active and pct > p.threshold order by p.threshold limit 1;
  if pol.id is not null and not public._is_brand_admin(s, e.brand_id) then
    apr := public._brand_approver(e.brand_id, s.id);
    insert into public.staff_requests(kind, event_id, requested_by, approver, action, title, note, deadline, policy_id)
    values ('approval', e.id, s.id, apr, jsonb_build_object('type', 'set_price', 'slug', e.slug, 'type_id', t.id, 'price', p_price,
        'title', 'Preț ' || t.name || ': ' || t.price || ' € → ' || p_price || ' €', 'why', 'Schimbare de ' || round(pct) || '%, peste pragul de ' || pol.threshold || '% al brandului'),
      'Preț ' || t.name || ': ' || t.price || ' € → ' || p_price || ' € (' || case when p_price >= t.price then '+' else '−' end || round(pct) || '%)',
      'Politica brandului: peste ' || pol.threshold || '% cere aprobare', now() + make_interval(hours => pol.deadline_hours), pol.id)
    returning id into rid;
    perform public._audit_ev(s.name, s.role, 'Cerere de aprobare: schimbare de preț', t.name || ': ' || t.price || ' € → ' || p_price || ' € · aprobă '
      || split_part((select name from public.staff where id = apr), ' ·', 1), 'allowed', e.id, 'ecran');
    return public._err('needs_approval', jsonb_build_object('approver', split_part((select name from public.staff where id = apr), ' ·', 1), 'request_id', rid, 'threshold', pol.threshold));
  end if;
  update public.ticket_types set price = p_price where id = p_type;
  perform public._audit(s.name, s.role, 'Modificare preț', t.name || ': ' || t.price || ' € → ' || p_price || ' €', 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- console_step_add: from 013, patched in 015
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
  if n >= 200 then return public._err('too_many_steps'); end if;   -- 015: no low limit (PLAN-4)
  insert into public.event_steps(event_id, title, why, role, phase, section, due_on, created_by, created_by_id)
    values (e.id, ttl, nullif(left(trim(coalesce(p_step->>'why', '')), 300), ''), r, ph, sec, due, s.name, s.id) returning id into sid;
  perform public._audit(s.name, s.role, 'Pas adăugat în plan',
    e.name || ': ' || ttl || ' · ' || public._role_ro(r) || coalesce(' · până pe ' || to_char(due, 'DD.MM.YYYY'), ''), 'allowed');
  return jsonb_build_object('ok', true, 'key', 'c-' || sid);
end $$;

-- ---------------------------------------------------------------- console_home: from 012, patched in 015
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
      'audit', s.role in ('owner', 'manager', 'finance'), 'team', s.role <> 'gate', 'assistant', s.role <> 'gate',
      'people', s.role <> 'gate', 'org', s.role <> 'gate', 'dashboard', s.role in ('owner', 'manager', 'finance'), 'integrations', s.role <> 'gate',
      'brand_admin', exists (select 1 from public.brand_admins a where a.staff_id = s.id)),
    'unread', (select count(*) from public.notifications n where n.staff_id = s.id and n.read_at is null),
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
        'run', public._runs_event(s, e.id), 'draft', e.draft, 'lifecycle', public._lifecycle(e),
        'brand', (select jsonb_build_object('slug', b.slug, 'name', b.name) from public.brands b where b.id = e.brand_id),
        'plan', pl.plan,
        'team_plan', public._team_plan(e)) as x
      from public.events e
      cross join lateral (select public._plan(e) as plan) pl
      where not e.is_loadtest and public._sees_event(s, e.id)) ev));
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
  public.console_step_comment(text, text, text, text)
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
