-- 019: the demo's two kinds of sale (30 Nov 2026), so a shareholder can live through both on a phone.
--   * A high-demand drop that comes back every 10 minutes (Closing Party Costinești): a 2.5-minute countdown while the
--     waiting room fills with 10,000 simulated fans, the random draw at the start, admission at a pace that lets the
--     10,000 through in about 5.5 minutes, and stock that the simulated crowd buys as it comes through; then a few open
--     minutes before the next drop. Real fans go through exactly the same waiting room, draw, queue, hold and checkout.
--     demo_drop_tick() runs from pg_cron every 10 seconds, and only while the demo is on.
--   * The year-long sale: public_sale_plan(slug) gives the event page its sale stages (registration and draw, each price
--     wave with its dates and prices, resale, the event) and, for a drop, its live state (people waiting, stock per type).
-- A drop's stock is the simulation's, so drop events stay out of the organizer console (_sees_event, _runs_event).
-- Safe to re-run, after 001–018.

create table if not exists public.demo_drops (
  event_id uuid primary key references public.events(id) on delete cascade,
  period_s int not null default 600,       -- one drop every 10 minutes, on the clock (:00, :10, :20…)
  countdown_s int not null default 150,    -- the waiting room is open 2.5 minutes before the start
  crowd int not null default 10000,        -- simulated fans in the waiting room
  drain_s int not null default 330,        -- how long the crowd takes to get through
  take_pct int not null default 80,        -- how much of each ticket type the crowd buys by then
  caps jsonb not null default '{}'::jsonb, -- each ticket type's stock for one drop
  sold0 jsonb not null default '{}'::jsonb,-- what real fans had bought when the current drop started
  cycle_start timestamptz,
  crowd_in int not null default 0
);
alter table public.demo_drops enable row level security;

-- the console never sees a drop event (its stock moves with the simulation)
create or replace function public._sees_event(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and not exists (select 1 from public.demo_drops dd where dd.event_id = p_event) and (s.role in ('owner', 'finance')
    or exists (select 1 from public.event_staff es where es.event_id = p_event and es.staff_id = s.id and public._member_now(es.starts_on, es.ends_on)))
$$;
create or replace function public._runs_event(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and not exists (select 1 from public.demo_drops dd where dd.event_id = p_event) and (s.role = 'owner'
    or (s.role = 'manager' and exists (select 1 from public.event_staff es where es.event_id = p_event and es.staff_id = s.id and public._member_now(es.starts_on, es.ends_on))))
$$;

-- the drop event (created once, listed for fans, outside every brand so no organizer page lists it), and the price waves of
-- the year-long sales; deliver/demo-start.sql runs it after the showcase
create or replace function public._demo_drop_setup()
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare eid uuid;
begin
  select id into eid from public.events where slug = 'closing-party-2027';
  if eid is null then
    insert into public.events(slug, name, subtitle, venue, starts_at, ends_at, kind, accent, description, golive_at, admit_per_sec, admit_burst,
      max_per_person, resale_cap_pct, fee_platform_pct, fee_org_pct, listed, scale, created_by, announced_at, resale_enabled)
    values ('closing-party-2027', 'Closing Party Costinești', 'Ultima noapte a verii, pe plajă, până la răsărit', 'NIBIRU Arena, Costinești',
      timestamptz '2027-08-28 22:00+03', timestamptz '2027-08-29 06:00+03', 'Petrecere', '#2DD4BF',
      'Petrecerea care închide sezonul la NIBIRU: patru DJ pe două scene, artificii la miezul nopții și micul dejun pe plajă, la răsărit. Fan Pit-ul e chiar în fața scenei mari; VIP-ul are terasă separată, bar și intrare proprie.',
      now() + interval '1 hour', 30, 20, 4, 120, 3, 5, true, 'medium', 'Andreea Marin', now(), true)
    returning id into eid;
    update public.events set brand_id = null where id = eid;
    insert into public.ticket_types(event_id, name, description, price, capacity, sort) values
      (eid, 'Acces General', 'Intrare pe plajă, la ambele scene', 39, 5000, 0),
      (eid, 'Fan Pit', 'În fața scenei mari', 59, 800, 1),
      (eid, 'VIP', 'Terasă separată, bar și intrare proprie', 129, 200, 2);
  end if;
  -- a fresh drop at the next tick (after reset-demo the counts it remembered no longer hold)
  insert into public.demo_drops(event_id) values (eid) on conflict (event_id) do update set cycle_start = null;
  -- the year-long sales: price waves on more passes (only where a pass has none), each priced at the wave that is on now
  insert into public.price_waves(ticket_type_id, ord, label, price, until_sold, until_on, until_at)
  select t.id, w.ord, w.label, w.price, w.until_sold, w.until_on::date, case when w.until_on is not null then (w.until_on::date + time '23:59:59') at time zone 'Europe/Bucharest' end
  from public.ticket_types t join public.events ev on ev.id = t.event_id
  join (values
    ('beach-please-2027', 'General Access Plus', 1, 'Early bird', 169, null::int, '2026-12-15'), ('beach-please-2027', 'General Access Plus', 2, 'Valul 2', 189, null, '2027-03-31'),
    ('beach-please-2027', 'General Access Plus', 3, 'Final', 209, null, null),
    ('beach-please-2027', 'Golden Circle', 1, 'Early bird', 279, null, '2026-12-15'), ('beach-please-2027', 'Golden Circle', 2, 'Valul 2', 299, null, '2027-03-31'),
    ('beach-please-2027', 'Golden Circle', 3, 'Final', 329, null, null),
    ('beach-please-2027', 'Camping Pass', 1, 'Early bird', 39, null, '2026-12-15'), ('beach-please-2027', 'Camping Pass', 2, 'Final', 49, null, null),
    ('sunset-session', 'Acces General', 1, 'Early bird', 25, 1000, null), ('sunset-session', 'Acces General', 2, 'Valul 2', 29, null, '2027-05-31'),
    ('sunset-session', 'Acces General', 3, 'Final', 35, null, null),
    ('sunset-session', 'Fan Pit', 1, 'Early bird', 39, 150, null), ('sunset-session', 'Fan Pit', 2, 'Final', 49, null, null)
  ) as w(slug, tname, ord, label, price, until_sold, until_on) on w.slug = ev.slug and w.tname = t.name
  where not exists (select 1 from public.price_waves x where x.ticket_type_id = t.id and x.ord <> w.ord)
  on conflict (ticket_type_id, ord) do nothing;
  update public.ticket_types t set price = w.price
  from (select distinct on (pw.ticket_type_id) pw.ticket_type_id, pw.price from public.price_waves pw join public.ticket_types tt on tt.id = pw.ticket_type_id
        where (pw.until_at is null or pw.until_at > now()) and (pw.until_sold is null or tt.sold < pw.until_sold)
        order by pw.ticket_type_id, pw.ord) w
  where t.id = w.ticket_type_id and t.price <> w.price
    and t.event_id in (select id from public.events where slug in ('beach-please-2027', 'sunset-session'));
  return jsonb_build_object('ok', true, 'slug', 'closing-party-2027');
end $$;

-- one step of every drop (pg_cron, every 10 seconds)
create or replace function public.demo_drop_tick()
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare d public.demo_drops; e public.events; t timestamptz := clock_timestamp(); cs timestamptz; gl timestamptz;
  target int; f numeric; v_caps jsonb; out jsonb := '[]'::jsonb;
begin
  if (select value from public.settings where key = 'demo') is distinct from 'on' then
    return jsonb_build_object('ok', true, 'on', false);
  end if;
  for d in select * from public.demo_drops for update loop
    select * into e from public.events where id = d.event_id;
    continue when e.id is null;
    cs := to_timestamp(floor(extract(epoch from t) / d.period_s) * d.period_s);
    gl := cs + make_interval(secs => d.countdown_s);
    -- a new drop: the last one's queue goes; the stock is whole again (real fans keep what they bought or still hold)
    if d.cycle_start is distinct from cs then
      v_caps := d.caps;
      if v_caps = '{}'::jsonb then
        select coalesce(jsonb_object_agg(tt.id::text, tt.capacity - tt.sold - tt.held), '{}'::jsonb) into v_caps from public.ticket_types tt where tt.event_id = e.id;
      end if;
      delete from public.queue_entries where event_id = e.id;
      update public.events set golive_at = gl, shuffled = false, next_pos = 0, admit_burst = 20,
        admit_per_sec = round(d.crowd::numeric / d.drain_s, 1) where id = e.id;
      update public.demo_drops set caps = v_caps, cycle_start = cs, crowd_in = 0,
        sold0 = (select coalesce(jsonb_object_agg(tt.id::text, tt.sold), '{}'::jsonb) from public.ticket_types tt where tt.event_id = e.id)
        where event_id = e.id returning * into d;
      select * into e from public.events where id = d.event_id;
    end if;
    gl := e.golive_at;   -- the event's own start time is the one fans see and the queue uses
    -- the waiting room fills during the first 85% of the countdown (and is full by the draw)
    if not e.shuffled and d.crowd_in < d.crowd then
      target := case when t >= gl then d.crowd   -- a late tick still draws the whole crowd
        else least(d.crowd, round(d.crowd * (0.12 + 0.88 * greatest(0, extract(epoch from t - cs)) / greatest(1, d.countdown_s * 0.85)))::int) end;
      if target > d.crowd_in then
        insert into public.queue_entries(event_id, token, pre_golive, joined_at)
        select e.id, 'demo-crowd-' || extract(epoch from cs)::bigint || '-' || g, true, t - random() * interval '20 seconds'
        from generate_series(d.crowd_in + 1, target) g
        on conflict (event_id, token) do nothing;
        update public.demo_drops set crowd_in = target where event_id = e.id;
      end if;
    end if;
    -- the start: the draw, even if no real fan has asked yet
    if t >= gl and not e.shuffled then perform public._ensure_shuffled(e.id); end if;
    -- the stock: the crowd buys as it comes through (a little after admission), real fans' holds and sales count too
    f := case when t < gl then 0 else least(1, greatest(0, extract(epoch from t - gl - interval '20 seconds') / d.drain_s)) end;
    update public.ticket_types tt
      set capacity = tt.sold + greatest(tt.held, c.cap - floor(c.cap * d.take_pct / 100.0 * f)::int - (tt.sold - c.sold0))
    from (select k::uuid as id, (v #>> '{}')::int as cap, coalesce((d.sold0 ->> k)::int, 0) as sold0 from jsonb_each(d.caps) x(k, v)) c
    where tt.id = c.id and tt.event_id = e.id;
    out := out || jsonb_build_object('slug', e.slug, 'golive_at', gl, 'crowd_in', (select crowd_in from public.demo_drops where event_id = e.id), 'taken_pct', round(f * d.take_pct));
  end loop;
  return jsonb_build_object('ok', true, 'on', true, 'drops', out);
end $$;

-- the event page's sale plan: its stages, and for a drop its live state
create or replace function public.public_sale_plan(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e public.events; d public.demo_drops;
begin
  select * into e from public.events where slug = p_slug;
  if not found or e.draft then return public._err('event_not_found'); end if;
  select * into d from public.demo_drops where event_id = e.id;
  return jsonb_build_object('ok', true, 'server_now', now(),
    'registration', e.registration_required, 'announced_at', e.announced_at, 'golive_at', e.golive_at,
    'starts_at', e.starts_at, 'ends_at', e.ends_at, 'resale_until', public._resale_cutoff(e), 'resale', e.resale_enabled,
    -- the price waves, wave by wave across the event's passes (not the extras)
    'waves', (select coalesce(jsonb_agg(w order by (w->>'ord')::int), '[]'::jsonb) from (
        select jsonb_build_object('ord', pw.ord, 'label', max(pw.label), 'until_on', max(pw.until_on), 'until_sold', max(pw.until_sold),
          'from_price', min(pw.price), 'types', jsonb_agg(jsonb_build_object('name', t.name, 'price', pw.price) order by t.sort, t.price)) as w
        from public.price_waves pw join public.ticket_types t on t.id = pw.ticket_type_id
        where t.event_id = e.id and not t.addon group by pw.ord) q),
    'current_wave', (select min(pw.ord) from public.price_waves pw join public.ticket_types t on t.id = pw.ticket_type_id
        where t.event_id = e.id and not t.addon and (pw.until_at is null or pw.until_at > now()) and (pw.until_sold is null or t.sold < pw.until_sold)),
    'in_queue', (select count(*) from public.queue_entries q where q.event_id = e.id),
    -- still waiting: everyone before the start, then those the admission pace has not reached yet
    'waiting', case when e.golive_at > now() then (select count(*) from public.queue_entries q where q.event_id = e.id)
      else (select count(*) from public.queue_entries q where q.event_id = e.id and (q.position is null or q.position > public._admitted_upto(e))) end,
    'drop', case when d.event_id is null then null else jsonb_build_object(
      'every_min', d.period_s / 60, 'crowd', d.crowd,
      'next_golive', case when e.golive_at > now() then e.golive_at
                          else to_timestamp(floor(extract(epoch from now()) / d.period_s) * d.period_s + d.period_s + d.countdown_s) end,
      'stock', (select coalesce(jsonb_object_agg(tt.id::text, jsonb_build_object('of', (d.caps ->> tt.id::text)::int, 'left', greatest(0, tt.capacity - tt.sold - tt.held))), '{}'::jsonb)
        from public.ticket_types tt where tt.event_id = e.id)) end);
end $$;

-- ================================================================ permissions
revoke execute on function public._demo_drop_setup(), public.demo_drop_tick() from public, anon, authenticated;
revoke execute on function public.public_sale_plan(text) from public;
grant execute on function public.public_sale_plan(text) to anon, authenticated;
