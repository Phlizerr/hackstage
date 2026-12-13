-- 020: when each ticket type goes on sale (29 Nov 2026).
-- Sebastian asked for the sale's stages to live in the console, on the tickets page, next to a field where the organizer
-- plans when each ticket type goes on sale and appears on the event page. A type with a planned time is not shown to fans
-- and cannot be held before that time; no time = on sale with the event (its sale start, `events.golive_at`).
-- Redefines: reserve (002), public_home (004), public_event (015), console_event (015), console_type_add and
-- console_type_update (013), public_sale_plan (019). Safe to re-run, in order after 019.

alter table public.ticket_types add column if not exists sale_starts_at timestamptz;

-- on sale now: no planned time, or the planned time has passed
create or replace function public._on_sale(p_at timestamptz)
returns boolean language sql stable set search_path = public as $$
  select p_at is null or p_at <= now()
$$;

-- the price waves, wave by wave across the event's passes (not the extras), and the wave on now.
-- p_all: every pass (the console); otherwise only the passes on sale now (the public page)
create or replace function public._sale_waves(p_event uuid, p_all boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'waves', (select coalesce(jsonb_agg(w order by (w->>'ord')::int), '[]'::jsonb) from (
        select jsonb_build_object('ord', pw.ord, 'label', max(pw.label), 'until_on', max(pw.until_on), 'until_sold', max(pw.until_sold),
          'from_price', min(pw.price), 'types', jsonb_agg(jsonb_build_object('name', t.name, 'price', pw.price) order by t.sort, t.price)) as w
        from public.price_waves pw join public.ticket_types t on t.id = pw.ticket_type_id
        where t.event_id = p_event and not t.addon and (p_all or public._on_sale(t.sale_starts_at)) group by pw.ord) q),
    'current_wave', (select min(pw.ord) from public.price_waves pw join public.ticket_types t on t.id = pw.ticket_type_id
        where t.event_id = p_event and not t.addon and (p_all or public._on_sale(t.sale_starts_at))
          and (pw.until_at is null or pw.until_at > now()) and (pw.until_sold is null or t.sold < pw.until_sold)))
$$;

-- ---------------------------------------------------------------- reserve: from 002, a type not on sale yet is refused
create or replace function public.reserve(p_slug text, p_token text, p_type uuid, p_qty int)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e public.events; q public.queue_entries; t public.ticket_types; owned int; hid uuid; exp timestamptz; st timestamptz;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  select * into q from public.queue_entries where event_id = e.id and token = p_token;
  if not found or now() < e.golive_at or q.position is null or q.position > public._admitted_upto(e) then
    insert into public.bot_blocks(event_id, reason) values (e.id, 'reserve_without_admission');
    return public._err('not_admitted');
  end if;
  if p_qty is null or p_qty < 1 or p_qty > e.max_per_person then
    return public._err('qty_limit', jsonb_build_object('max', e.max_per_person));
  end if;
  -- a ticket type the organizer planned for later (020)
  select sale_starts_at into st from public.ticket_types where id = p_type and event_id = e.id;
  if not public._on_sale(st) then return public._err('not_on_sale_yet', jsonb_build_object('at', st)); end if;
  select coalesce(sum(qty), 0) into owned from public.holds
    where token = p_token and event_id = e.id and status = 'active' and expires_at > now();
  owned := owned + (select count(*) from public.tickets tk join public.orders o on o.id = tk.order_id
                    where o.token = p_token and o.event_id = e.id);
  if owned + p_qty > e.max_per_person then
    return public._err('limit_reached', jsonb_build_object('max', e.max_per_person, 'owned', owned));
  end if;
  perform public._release_expired(p_type);
  -- atomic hold: succeeds only if stock is still there (and the type on sale) at the moment of the write
  update public.ticket_types set held = held + p_qty
    where id = p_type and event_id = e.id and held + sold + p_qty <= capacity and public._on_sale(sale_starts_at)
    returning * into t;
  if not found then return public._err('sold_out'); end if;
  exp := now() + interval '10 minutes';
  insert into public.holds(event_id, ticket_type_id, token, qty, expires_at)
    values (e.id, t.id, p_token, p_qty, exp) returning id into hid;
  return jsonb_build_object('ok', true, 'hold_id', hid, 'expires_at', exp, 'server_now', now(),
    'type', t.name, 'price', t.price, 'qty', p_qty, 'total', t.price * p_qty);
end $$;

-- ---------------------------------------------------------------- public_home: from 004, "de la" counts the passes on sale now
create or replace function public.public_home()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'starts_at'), '[]'::jsonb) from (
    select jsonb_build_object(
      'slug', e.slug, 'name', e.name, 'subtitle', e.subtitle, 'venue', e.venue,
      'starts_at', e.starts_at, 'ends_at', e.ends_at, 'golive_at', e.golive_at, 'kind', e.kind, 'accent', e.accent,
      'min_price', (select coalesce(min(price) filter (where not addon and public._on_sale(sale_starts_at)), min(price) filter (where not addon), min(price))
        from public.ticket_types t where t.event_id = e.id),
      'available', (select coalesce(sum(capacity - sold - held) filter (where not addon), 0) from public.ticket_types t where t.event_id = e.id),
      'capacity', (select coalesce(sum(capacity) filter (where not addon), 0) from public.ticket_types t where t.event_id = e.id)
    ) as x
    from public.events e where e.listed and not e.is_loadtest
  ) s
$$;

-- ---------------------------------------------------------------- public_event: from 015, only the types on sale now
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
      from public.ticket_types t where t.event_id = e.id and public._on_sale(t.sale_starts_at)),
    -- when the next planned ticket type goes on sale (020); the page uses it only while no pass is on sale
    'next_sale_at', (select min(t.sale_starts_at) from public.ticket_types t where t.event_id = e.id and not t.addon and t.sale_starts_at > now()),
    'queue', jsonb_build_object(
      'in_queue', (select count(*) from public.queue_entries q where q.event_id = e.id),
      'admitted_upto', public._admitted_upto(e)),
    'resale_open', (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'open')
  );
end $$;

-- ---------------------------------------------------------------- public_sale_plan: from 019, the waves of the passes on sale now
create or replace function public.public_sale_plan(p_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e public.events; d public.demo_drops; sw jsonb;
begin
  select * into e from public.events where slug = p_slug;
  if not found or e.draft then return public._err('event_not_found'); end if;
  select * into d from public.demo_drops where event_id = e.id;
  sw := public._sale_waves(e.id, false);
  return jsonb_build_object('ok', true, 'server_now', now(),
    'registration', e.registration_required, 'announced_at', e.announced_at, 'golive_at', e.golive_at,
    'starts_at', e.starts_at, 'ends_at', e.ends_at, 'resale_until', public._resale_cutoff(e), 'resale', e.resale_enabled,
    'waves', sw->'waves', 'current_wave', sw->'current_wave',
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

-- ---------------------------------------------------------------- console_type_add: from 013, with the planned on-sale time
create or replace function public.console_type_add(p_session text, p_slug text, p_type jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; nm text := left(trim(coalesce(p_type->>'name', '')), 60); pr int; cap int; ad boolean; n int; tid uuid; st timestamptz;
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
    st := nullif(p_type->>'sale_starts_at', '')::timestamptz;
  exception when others then return public._err('bad_request');
  end;
  if length(nm) < 2 or pr is null or pr < 0 or pr > 100000 or cap is null or cap < 1 or cap > 200000 then return public._err('bad_request'); end if;
  if st is not null and st >= coalesce(e.ends_at, e.starts_at) then return public._err('bad_dates'); end if;
  select count(*) into n from public.ticket_types where event_id = e.id;
  if n >= 12 then return public._err('too_many_types'); end if;
  insert into public.ticket_types(event_id, name, description, price, capacity, sort, addon, sale_starts_at)
    values (e.id, nm, nullif(left(trim(coalesce(p_type->>'description', '')), 200), ''), pr, cap,
            (select coalesce(max(sort), 0) + 1 from public.ticket_types where event_id = e.id), ad, st)
    returning id into tid;
  perform public._audit(s.name, s.role, 'Tip de bilet adăugat',
    e.name || ': ' || nm || ' · ' || pr || ' € · ' || public._fmt(cap) || ' locuri' || case when ad then ' · extra' else '' end
      || case when st is not null then ' · în vânzare de pe ' || to_char(st at time zone 'Europe/Bucharest', 'DD.MM.YYYY HH24:MI') else '' end, 'allowed');
  return jsonb_build_object('ok', true, 'id', tid);
end $$;

-- ---------------------------------------------------------------- console_type_update: from 013, with the planned on-sale time
-- name, description, capacity (never below what is sold or held), and when the type goes on sale ('' = with the event).
-- A type that has already sold cannot be moved to a later time (its buyers and its resale market stay).
create or replace function public.console_type_update(p_session text, p_type uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.ticket_types; e public.events; nm text; cap int; st timestamptz; moved boolean := false;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.ticket_types where id = p_type;
  if not found then return public._err('type_not_found'); end if;
  if not public._runs_event(s, t.event_id) then
    perform public._audit(s.name, s.role, 'Încercare modificare tip de bilet', t.name, 'denied');
    return public._err('permission_denied');
  end if;
  select * into e from public.events where id = t.event_id;
  nm := coalesce(nullif(left(trim(coalesce(p_patch->>'name', '')), 60), ''), t.name);
  begin cap := coalesce(round((p_patch->>'capacity')::numeric)::int, t.capacity); exception when others then return public._err('bad_request'); end;
  if length(nm) < 2 or cap > 200000 then return public._err('bad_request'); end if;
  if cap < t.sold + t.held then return public._err('capacity_below_sold', jsonb_build_object('min', t.sold + t.held)); end if;
  st := t.sale_starts_at;
  if p_patch ? 'sale_starts_at' then
    begin st := nullif(p_patch->>'sale_starts_at', '')::timestamptz; exception when others then return public._err('bad_request'); end;
    if st is not null and st >= coalesce(e.ends_at, e.starts_at) then return public._err('bad_dates'); end if;
    if st is not null and st > now() and t.sold + t.held > 0 then return public._err('already_selling'); end if;
    moved := st is distinct from t.sale_starts_at;
  end if;
  update public.ticket_types set name = nm, capacity = cap, sale_starts_at = st,
    description = case when p_patch ? 'description' then nullif(left(trim(coalesce(p_patch->>'description', '')), 200), '') else description end
  where id = t.id;
  perform public._audit(s.name, s.role, 'Tip de bilet modificat',
    t.name || case when nm <> t.name then ' → ' || nm else '' end || ' · ' || public._fmt(t.capacity) || ' → ' || public._fmt(cap) || ' locuri'
      || case when moved then ' · în vânzare: ' || coalesce(to_char(t.sale_starts_at at time zone 'Europe/Bucharest', 'DD.MM.YYYY HH24:MI'), 'odată cu evenimentul')
           || ' → ' || coalesce(to_char(st at time zone 'Europe/Bucharest', 'DD.MM.YYYY HH24:MI'), 'odată cu evenimentul') else '' end, 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- console_event: from 015, with each type's on-sale time and the sale's stages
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
      'announced_at', e.announced_at, 'resale_until', public._resale_cutoff(e),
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
    'stages', public._sale_waves(e.id, true),
    'types', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'description', t.description, 'price', t.price,
        'capacity', t.capacity, 'sold', t.sold, 'held', t.held, 'addon', t.addon,
        'sale_starts_at', t.sale_starts_at, 'live', public._on_sale(t.sale_starts_at),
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

-- ================================================================ permissions
revoke execute on function public._on_sale(timestamptz), public._sale_waves(uuid, boolean) from public, anon, authenticated;
