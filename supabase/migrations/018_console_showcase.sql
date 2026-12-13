-- 018: the console as a product (29 Nov 2026).
--   * Events can be edited after they are created (console_event_update), and publishing takes real sale and end dates.
--   * Every event opens on an overview built from its own orders, tickets and entries (console_event_overview).
--   * The live board reads real entries per gate from the tickets (tickets.entry_gate), not a browser simulation.
--   * A showcase data set (_showcase_seed): full names and a real-sized team, a past event that ran from sale to
--     settlement, plans in progress, credentials, shifts, an open approval and an audit history, so the platform can be
--     shown populated. It is re-runnable and adds only what is missing. deliver/demo-start.sql runs it before seeding the
--     demo market, then _showcase_backdate(), so the market's sales spread over the weeks since each sale opened.
-- Safe to re-run, after 001–017.

alter table public.tickets add column if not exists entry_gate text;   -- the gate a ticket entered through, when known
create index if not exists tickets_checkin_idx on public.tickets(event_id, checked_in_at) where checked_in_at is not null;

-- a show day as a time window: opens on its date, closes the next morning when the closing hour is earlier
create or replace function public._day_window(d public.event_days)
returns tstzrange language sql stable as $$
  select tstzrange((d.day + d.opens) at time zone 'Europe/Bucharest',
                   ((d.day + (d.closes <= d.opens)::int) + d.closes) at time zone 'Europe/Bucharest', '[)')
$$;

-- ================================================================ edit an event after it was created
create or replace function public.console_event_update(p_session text, p_slug text, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; n public.events; ch text[] := '{}'; d int; mx int;
  f text := 'DD.MM.YYYY HH24:MI';
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or e.is_loadtest or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not (public._runs_event(s, e.id) or public._is_brand_admin(s, e.brand_id)) then
    perform public._audit_ev(s.name, s.role, 'Încercare modificare detalii eveniment', e.name, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  if e.settled_at is not null then return public._err('event_settled'); end if;
  if jsonb_typeof(p_patch) <> 'object' then return public._err('bad_request'); end if;
  n := e;
  if p_patch ? 'name' then
    if length(trim(coalesce(p_patch->>'name', ''))) < 3 then return public._err('invalid_draft'); end if;
    n.name := left(trim(p_patch->>'name'), 80);
  end if;
  if p_patch ? 'subtitle' then n.subtitle := nullif(left(trim(coalesce(p_patch->>'subtitle', '')), 120), ''); end if;
  if p_patch ? 'venue' then n.venue := nullif(left(trim(coalesce(p_patch->>'venue', '')), 120), ''); end if;
  if p_patch ? 'description' then n.description := nullif(left(trim(coalesce(p_patch->>'description', '')), 1200), ''); end if;
  begin
    if p_patch ? 'starts_at' then n.starts_at := nullif(p_patch->>'starts_at', '')::timestamptz; end if;
    if p_patch ? 'ends_at' then n.ends_at := nullif(p_patch->>'ends_at', '')::timestamptz; end if;
    if nullif(p_patch->>'golive_at', '') is not null then n.golive_at := (p_patch->>'golive_at')::timestamptz; end if;
  exception when others then return public._err('bad_dates');
  end;
  if p_patch ? 'max_per_person' then
    mx := (public._org_rules(e.id)->>'max_per_person_max')::int;
    n.max_per_person := least(greatest(1, coalesce(nullif(p_patch->>'max_per_person', '')::int, e.max_per_person)), coalesce(mx, 10));
  end if;
  if n.starts_at is null or (n.ends_at is not null and n.ends_at <= n.starts_at) or n.golive_at > n.starts_at then return public._err('bad_dates'); end if;
  -- what changed, before → after, for the audit log
  if n.name is distinct from e.name then ch := ch || ('nume: ' || e.name || ' → ' || n.name); end if;
  if n.subtitle is distinct from e.subtitle then ch := ch || 'subtitlu'::text; end if;
  if n.venue is distinct from e.venue then ch := ch || ('locație: ' || coalesce(e.venue, '—') || ' → ' || coalesce(n.venue, '—')); end if;
  if n.description is distinct from e.description then ch := ch || 'descriere'::text; end if;
  if n.starts_at is distinct from e.starts_at then ch := ch || ('start: ' || coalesce(to_char(e.starts_at at time zone 'Europe/Bucharest', f), '—') || ' → ' || to_char(n.starts_at at time zone 'Europe/Bucharest', f)); end if;
  if n.ends_at is distinct from e.ends_at then ch := ch || ('final: ' || coalesce(to_char(e.ends_at at time zone 'Europe/Bucharest', f), '—') || ' → ' || coalesce(to_char(n.ends_at at time zone 'Europe/Bucharest', f), '—')); end if;
  if n.golive_at is distinct from e.golive_at then ch := ch || ('start vânzare: ' || to_char(e.golive_at at time zone 'Europe/Bucharest', f) || ' → ' || to_char(n.golive_at at time zone 'Europe/Bucharest', f)); end if;
  if n.max_per_person is distinct from e.max_per_person then ch := ch || ('bilete de persoană: ' || e.max_per_person || ' → ' || n.max_per_person); end if;
  if cardinality(ch) = 0 then return jsonb_build_object('ok', true, 'changed', false); end if;
  update public.events set name = n.name, subtitle = n.subtitle, venue = n.venue, description = n.description,
    starts_at = n.starts_at, ends_at = n.ends_at, golive_at = n.golive_at, max_per_person = n.max_per_person where id = e.id;
  -- the site's days move with the start date
  d := (n.starts_at at time zone 'Europe/Bucharest')::date - (coalesce(e.starts_at, n.starts_at) at time zone 'Europe/Bucharest')::date;
  if d <> 0 then update public.event_days set day = day + d where event_id = e.id; end if;
  perform public._audit_ev(s.name, s.role, 'Detalii eveniment modificate', e.name || ': ' || array_to_string(ch, '; '), 'allowed', e.id);
  return jsonb_build_object('ok', true, 'changed', true);
end $$;

-- ================================================================ publish: the 014 version, plus a sale start and an end date
create or replace function public.console_publish_event(p_session text, p_draft jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; eid uuid; slug text; t jsonb; i int := 0; n int; sc text; strat text; cap_pct int; total int := 0; sz jsonb;
  rules jsonb := public._brand_rules(coalesce((select b.id from public.brands b where b.slug = p_draft->>'brand' and b.parent_id is not null), (select b.id from public.brands b where b.slug = 'nibiru')));
  pri text := nullif(p_draft->>'priority', ''); st timestamptz; en timestamptz; gl timestamptz;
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
  begin
    st := nullif(p_draft->>'starts_at', '')::timestamptz;
    en := nullif(p_draft->>'ends_at', '')::timestamptz;
    gl := nullif(p_draft->>'golive_at', '')::timestamptz;
  exception when others then return public._err('bad_dates');
  end;
  if (en is not null and (st is null or en <= st)) or (gl is not null and st is not null and gl > st) then return public._err('bad_dates'); end if;
  select count(*) into n from public.events where created_by is not null and created_at > now() - interval '1 day';
  if n >= 40 then return public._err('too_many_events_today'); end if;
  select coalesce(sum(greatest(1, least(coalesce((x->>'capacity')::int, 100), 100000))), 0) into total
    from (select x from jsonb_array_elements(p_draft->'ticket_types') x limit 6) q;
  sc := case when p_draft->>'scale' in ('small', 'medium', 'large') then p_draft->>'scale'
             when p_draft->>'onsale' = 'registration' or total >= 20000 then 'large' when total >= 1000 then 'medium' else 'small' end;
  sz := public._size_def(sc);
  strat := case when p_draft->>'onsale' in ('direct', 'queue', 'registration') then p_draft->>'onsale' else sz->>'onsale' end;
  cap_pct := least(greatest(100, least(coalesce((p_draft->>'resale_cap_pct')::int, (sz->>'resale_cap_pct')::int), 150)), (rules->>'resale_cap_max')::int);
  slug := trim(both '-' from regexp_replace(lower(translate(p_draft->>'name', 'ăâîșşțţĂÂÎȘŞȚŢ', 'aaisstt' || 'AAISSTT')), '[^a-z0-9]+', '-', 'g'));
  slug := left(slug, 40) || '-' || substr(encode(extensions.gen_random_bytes(3), 'hex'), 1, 4);
  insert into public.events(slug, name, subtitle, venue, starts_at, ends_at, description, golive_at, admit_per_sec, admit_burst,
                            max_per_person, created_by, scale, requires_account, registration_required, resale_cap_pct)
  values (slug, left(p_draft->>'name', 80), left(p_draft->>'subtitle', 120), left(p_draft->>'venue', 120),
          st, en, left(p_draft->>'description', 1200),
          coalesce(gl, now() + make_interval(secs => greatest(0, least(coalesce((p_draft->>'golive_in_seconds')::int, 0), 86400)))),
          3, 5, least(greatest(1, least(coalesce((p_draft->>'max_per_person')::int, (sz->>'max_per_person')::int), 10)), (rules->>'max_per_person_max')::int),
          s.name, sc, strat = 'registration', strat = 'registration', cap_pct)
  returning id into eid;
  -- the brand the draft names (014), and a private draft when asked (015: announced later)
  update public.events set brand_id = coalesce((select b.id from public.brands b where b.slug = p_draft->>'brand' and b.parent_id is not null), brand_id),
    draft = coalesce((p_draft->>'as_draft')::boolean, false), listed = not coalesce((p_draft->>'as_draft')::boolean, false),
    announced_at = case when coalesce((p_draft->>'as_draft')::boolean, false) then null else now() end where id = eid;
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
  perform public._audit_ev(s.name, s.role, case when coalesce((p_draft->>'as_draft')::boolean, false) then 'Ciornă eveniment creată' else 'Eveniment publicat' end,
    (p_draft->>'name') || ' · ' || lower(sz->>'label'), 'allowed', eid);
  return jsonb_build_object('ok', true, 'slug', slug, 'scale', sc);
end $$;

-- ================================================================ an event at a glance: sales over time, types, latest orders, entries
create or replace function public.console_event_overview(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; money boolean; tz text := 'Europe/Bucharest'; d0 date; d1 date; dd public.event_days; w tstzrange;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or e.is_loadtest or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if s.role = 'gate' then return public._err('permission_denied'); end if;
  money := s.role in ('owner', 'finance') or public._runs_event(s, e.id);
  -- the chart runs from the first sale (at most 90 days back, at least 14 days) to today, or to the event's end
  d1 := least((now() at time zone tz)::date, coalesce((coalesce(e.ends_at, e.starts_at) at time zone tz)::date, (now() at time zone tz)::date));
  d0 := coalesce((select (min(o.created_at) at time zone tz)::date from public.orders o where o.event_id = e.id), d1);
  d0 := least(greatest(d0, d1 - 89), d1 - 13);
  -- the show day with the most entries, for the entries chart
  select x.* into dd from public.event_days x where x.event_id = e.id
    order by (select count(*) from public.tickets k where k.event_id = e.id and k.checked_in_at <@ public._day_window(x)) desc, x.day_no limit 1;
  if dd.event_id is not null then w := public._day_window(dd); end if;
  return jsonb_build_object('ok', true, 'money', money, 'lifecycle', public._lifecycle(e),
    'sales', (select coalesce(jsonb_agg(jsonb_build_object('d', g::date,
        'tickets', (select count(*) from public.tickets k where k.event_id = e.id and k.order_id is not null and (k.created_at at time zone tz)::date = g::date),
        'revenue', case when money then (select coalesce(sum(o.total), 0) from public.orders o where o.event_id = e.id and (o.created_at at time zone tz)::date = g::date) end)
      order by g), '[]'::jsonb) from generate_series(d0, d1, interval '1 day') g),
    'totals', jsonb_build_object(
      'sold', (select coalesce(sum(t.sold), 0) from public.ticket_types t where t.event_id = e.id and not t.addon),
      'capacity', public._event_capacity(e.id),
      'orders', (select count(*) from public.orders o where o.event_id = e.id),
      'revenue', case when money then (select coalesce(sum(o.total), 0) from public.orders o where o.event_id = e.id) end,
      'sold_7d', (select count(*) from public.tickets k where k.event_id = e.id and k.order_id is not null and k.created_at > now() - interval '7 days'),
      'revenue_7d', case when money then (select coalesce(sum(o.total), 0) from public.orders o where o.event_id = e.id and o.created_at > now() - interval '7 days') end,
      'checked_in', (select count(*) from public.tickets k where k.event_id = e.id and k.status = 'checked_in'),
      'resale_trades', (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'sold'),
      'resale_listed', (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'open' and l.price is not null)),
    'types', (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'price', t.price, 'sold', t.sold, 'capacity', t.capacity, 'addon', t.addon,
        'revenue', case when money then (select coalesce(sum(k.face_value), 0) from public.tickets k where k.ticket_type_id = t.id and k.order_id is not null) end)
      order by t.addon, t.sort, t.price), '[]'::jsonb) from public.ticket_types t where t.event_id = e.id),
    'recent', case when money then (select coalesce(jsonb_agg(x order by x->>'at' desc), '[]'::jsonb) from (
        select jsonb_build_object('buyer', o.buyer_name, 'total', o.total, 'at', o.created_at,
          'qty', (select count(*) from public.tickets k where k.order_id = o.id),
          'type', (select t.name from public.tickets k join public.ticket_types t on t.id = k.ticket_type_id where k.order_id = o.id limit 1)) x
        from public.orders o where o.event_id = e.id order by o.created_at desc limit 8) r) else '[]'::jsonb end,
    'entries', case when w is null or not exists (select 1 from public.tickets k where k.event_id = e.id and k.checked_in_at <@ w) then null
      else jsonb_build_object('day_no', dd.day_no, 'day', dd.day,
        'total', (select count(*) from public.tickets k where k.event_id = e.id and k.checked_in_at <@ w),
        'buckets', (select coalesce(jsonb_agg(jsonb_build_object('t', to_char(b at time zone tz, 'HH24:MI'),
            'n', (select count(*) from public.tickets k where k.event_id = e.id and k.checked_in_at >= b and k.checked_in_at < b + interval '30 minutes')) order by b), '[]'::jsonb)
          from generate_series(lower(w), upper(w) - interval '1 minute', interval '30 minutes') b),
        'by_gate', (select coalesce(jsonb_agg(jsonb_build_object('name', coalesce(g.name, 'Poartă nespecificată'), 'n', z.n) order by z.n desc), '[]'::jsonb)
          from (select k.entry_gate, count(*) as n from public.tickets k where k.event_id = e.id and k.checked_in_at <@ w group by k.entry_gate) z
          left join public.event_gates g on g.event_id = e.id and g.key = z.entry_gate)) end);
end $$;

-- ================================================================ the live board, from real entries (016 + entries per gate)
create or replace function public.console_live(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; d public.event_days; w tstzrange; mode text; sw0 timestamptz; step interval; nb int := 0; dn int;
  tz text := 'Europe/Bucharest';
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  -- the day the board reads: the one open now (live); after the event, the one with the most entries; before it, today's or day 1
  select x.* into d from public.event_days x where x.event_id = e.id and now() <@ public._day_window(x) order by x.day_no limit 1;
  if d.event_id is not null then
    mode := 'live'; w := public._day_window(d); step := interval '5 minutes'; nb := 12; sw0 := now() - step * nb;
  elsif public._lifecycle(e) in ('closed', 'settled') then
    select x.* into d from public.event_days x where x.event_id = e.id
      order by (select count(*) from public.tickets k where k.event_id = e.id and k.checked_in_at <@ public._day_window(x)) desc, x.day_no desc limit 1;
    mode := 'past'; w := public._day_window(d); step := interval '30 minutes';
    nb := least(24, greatest(1, ceil(extract(epoch from upper(w) - lower(w)) / 1800)::int)); sw0 := lower(w);
  else
    select x.* into d from public.event_days x where x.event_id = e.id order by (x.day = (now() at time zone tz)::date) desc, x.day_no limit 1;
    mode := 'before'; w := case when d.event_id is not null then public._day_window(d) end;
  end if;
  dn := coalesce(d.day_no, 1);
  return jsonb_build_object('ok', true, 'day', dn, 'mode', mode, 'live', mode = 'live',
    'day_date', d.day, 'opens', to_char(d.opens, 'HH24:MI'), 'closes', to_char(d.closes, 'HH24:MI'),
    'can_alert', public._sees_event(s, e.id) and s.role <> 'finance', 'can_incident', public._runs_event(s, e.id) or s.role = 'ops' or public._is_brand_admin(s, e.brand_id),
    'checked_in', (select count(*) from public.tickets k where k.event_id = e.id and k.status = 'checked_in'),
    'inside', case when w is null then 0 else (select count(*) from public.tickets k where k.event_id = e.id and k.checked_in_at <@ w) end,
    'last5', (select count(*) from public.tickets k where k.event_id = e.id and k.checked_in_at > now() - interval '5 minutes'),
    'unknown_gate', case when w is null then 0 else (select count(*) from public.tickets k where k.event_id = e.id and k.checked_in_at <@ w and k.entry_gate is null) end,
    'buckets', (select coalesce(jsonb_agg(to_char((sw0 + step * b) at time zone tz, 'HH24:MI') order by b), '[]'::jsonb) from generate_series(0, nb - 1) b),
    'sold', (select coalesce(sum(sold), 0) from public.ticket_types t where t.event_id = e.id and not t.addon),
    'areas', (select coalesce(jsonb_agg(jsonb_build_object('key', a.key, 'name', a.name, 'capacity', a.capacity) order by a.sort), '[]'::jsonb) from public.event_areas a where a.event_id = e.id),
    'gates', (select coalesce(jsonb_agg(jsonb_build_object('key', g.key, 'name', g.name, 'group', g.group_name, 'area', g.area_key, 'kind', g.kind,
        'cover', (select split_part(name, ' ·', 1) from public.staff where id = public._gate_cover(e.id, g.key)),
        'need', (select coalesce(sum(sh.need), 0) from public.gate_shifts sh where sh.event_id = e.id and sh.gate_key = g.key and sh.day_no = dn),
        'posts', (select coalesce(jsonb_agg(jsonb_build_object('name', split_part(st.name, ' ·', 1), 'in', p.checked_in_at is not null, 'shift', to_char(sh.starts, 'HH24:MI') || '–' || to_char(sh.ends, 'HH24:MI'))), '[]'::jsonb)
          from public.gate_shifts sh join public.shift_posts p on p.shift_id = sh.id join public.staff st on st.id = p.staff_id where sh.event_id = e.id and sh.gate_key = g.key and sh.day_no = dn),
        'entries', case when w is null then 0 else (select count(*) from public.tickets k where k.event_id = e.id and k.entry_gate = g.key and k.checked_in_at <@ w) end,
        'series', (select coalesce(jsonb_agg((select count(*) from public.tickets k where k.event_id = e.id and k.entry_gate = g.key
            and k.checked_in_at >= sw0 + step * b and k.checked_in_at < sw0 + step * (b + 1)) order by b), '[]'::jsonb) from generate_series(0, nb - 1) b))
        order by g.sort), '[]'::jsonb) from public.event_gates g where g.event_id = e.id),
    'alerts', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'title', q.title, 'note', q.note, 'to', split_part(ap.name, ' ·', 1), 'from', split_part(rq.name, ' ·', 1),
        'state', case when q.status <> 'open' then 'rezolvată' when q.acked_at is not null then 'preluată' else 'deschisă' end, 'escalated', q.escalated,
        'at', q.created_at, 'acked_at', q.acked_at, 'acked_by', split_part(q.acked_by, ' ·', 1), 'done_at', q.decided_at) order by q.created_at desc), '[]'::jsonb)
      from (select * from public.staff_requests where event_id = e.id and kind = 'alert' order by created_at desc limit 12) q
      left join public.staff ap on ap.id = q.approver left join public.staff rq on rq.id = q.requested_by));
end $$;

-- ================================================================ showcase data
-- a person of the showcase team: found by name, or created with a fresh PIN (never a demo PIN, never the owner's)
create or replace function public._showcase_person(p_name text, p_role text, p_title text, p_kind text, p_company text, p_boss uuid,
  p_phone text, p_langs text[] default '{ro}')
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid; np text;
begin
  select id into sid from public.staff where name = p_name order by created_at limit 1;
  if sid is not null then return sid; end if;
  loop
    np := (100000 + floor(random() * 799999))::int::text;
    exit when np not like '2026%' and not exists (select 1 from public.staff x where x.pin = np);
  end loop;
  insert into public.staff(name, role, pin, title, kind, company, reports_to, phone, email, languages, invited_by, created_at)
  values (p_name, p_role, np, p_title, p_kind, p_company, p_boss, p_phone,
          lower(translate(replace(p_name, ' ', '.'), 'ăâîșțĂÂÎȘȚ', 'aaistAAIST')) || '@' || case when p_company like 'SecurPro%' then 'securpro.example' else 'nibiru.example' end,
          p_langs, 'Import', now() - interval '45 days' + random() * interval '20 days')
  returning id into sid;
  return sid;
end $$;

create or replace function public._showcase_join(p_event uuid, p_staff uuid, p_by text, p_from date default null, p_to date default null)
returns void language sql security definer set search_path = public as $$
  insert into public.event_staff(event_id, staff_id, added_by, starts_on, ends_on, created_at)
  select p_event, p_staff, p_by, p_from, p_to, now() - interval '30 days'
  where p_event is not null and p_staff is not null
  on conflict (event_id, staff_id) do nothing;
$$;

-- spread the demo market's official sales of the last 4 days over the weeks since each sale opened (more at the start, like a real
-- on-sale); a second run moves only what is still recent
create or replace function public._showcase_backdate()
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events; n int := 0; k int; span interval;
begin
  for e in select * from public.events where listed and not is_loadtest and golive_at < now() - interval '3 days' loop
    span := now() - interval '3 hours' - e.golive_at;
    with o as (select id, row_number() over (order by random()) rn, count(*) over () c from public.orders
                where event_id = e.id and token like 'demo-fan-%' and created_at > now() - interval '4 days'),
         t as (select id, e.golive_at + span * (case when rn <= c * 0.18 then random() * 0.05 else 0.05 + power(random(), 1.4) * 0.95 end) as at from o)
    update public.orders x set created_at = t.at from t where x.id = t.id;
    get diagnostics k = row_count;
    n := n + k;
    update public.tickets tk set created_at = o.created_at from public.orders o
      where tk.order_id = o.id and o.event_id = e.id and o.token like 'demo-fan-%' and tk.created_at is distinct from o.created_at;
  end loop;
  return jsonb_build_object('ok', true, 'orders', n);
end $$;

create or replace function public._showcase_seed()
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  tz text := 'Europe/Bucharest';
  fn text[] := array['Andrei','Maria','Ioana','Alexandru','Elena','Mihai','Ana','Cristina','Gabriel','Diana','Bogdan','Raluca','Vlad','Irina','Ștefan','Teodora',
    'Răzvan','Bianca','Florin','Alina','Darius','Sara','Tudor','Larisa','Cosmin','Denisa','Matei','Roxana','Luca','Paul','Iulia','Robert','Andra','Victor','Oana',
    'Lucian','Carmen','Radu','Simona','Adrian'];
  ln text[] := array['Popescu','Ionescu','Popa','Pop','Radu','Dumitru','Stan','Stoica','Gheorghe','Matei','Ciobanu','Rusu','Munteanu','Constantin','Marin','Florea',
    'Ilie','Dinu','Lazăr','Moldovan','Tudor','Neagu','Barbu','Cristea','Enache','Toma','Sandu','Moraru','Nistor','Dobre','Lupu','Mihai','Surdu','Tănase','Preda',
    'Voicu','Văduva','Ene','Oprea','Iordache'];
  own uuid; man uuid; fin uuid; ioa uuid; rad uuid; bia uuid; ele uuid; pau uuid; vla uuid;
  cri uuid; irn uuid; vic uuid; oan uuid; alx uuid; dia uuid; ana uuid;
  mar uuid; tud uuid; cos uuid; ali uuid; ste uuid; lar uuid; geo uuid; dar uuid; mat uuid;
  nib uuid; bpb uuid; bp uuid; sun uuid; ber uuid; stu uuid; sil uuid; hw uuid;
  tt public.ticket_types; r record; i int := 0; j int; q int; n int; tok text; nm text; oid uuid; at timestamptz; pr int; c text;
  hw_start timestamptz := timestamptz '2026-10-31 21:00+02'; hw_live timestamptz := timestamptz '2026-09-21 12:00+03';
  hw_ga uuid; hw_vip uuid; sid uuid; sh uuid; tid uuid;
  s_own text; s_man text; s_bia text; s_rad text; s_fin text;
  t_start timestamptz := now(); out jsonb := '{}'::jsonb;
begin
  perform setseed(0.4242);
  select id into own from public.staff where role = 'owner' order by created_at limit 1;
  select id into nib from public.brands where slug = 'nibiru';
  select id into bpb from public.brands where slug = 'beach-please';
  select id into bp from public.events where slug = 'beach-please-2027';
  select id into sun from public.events where slug = 'sunset-session';
  select id into ber from public.events where slug = 'berarie-live';
  select id into stu from public.events where slug = 'stand-up-the-fool';
  select id into sil from public.events where slug = 'silent-disco-promenada';

  -- ---------------------------------------------------------------- 1. people: the demo personas get full names, the team around them
  select id into man from public.staff where pin = '202601';
  select id into fin from public.staff where pin = '202602';
  select id into ioa from public.staff where pin = '202603';
  select id into rad from public.staff where pin = '202604';
  select id into bia from public.staff where pin = '202605';
  select id into ele from public.staff where role = 'gate' and name like 'Elena%' order by created_at limit 1;
  select id into pau from public.staff where role = 'gate' and name like 'Paul%' order by created_at limit 1;
  select id into vla from public.staff where role = 'gate' and name like 'Vlad%' order by created_at limit 1;
  update public.staff set name = 'Andreea Marin', title = 'Manager evenimente', email = coalesce(email, 'andreea.marin@nibiru.example'), languages = '{ro,en}' where id = man;
  update public.staff set name = 'Mihai Dobre', title = 'Director financiar', email = coalesce(email, 'mihai.dobre@nibiru.example'), languages = '{ro,en}' where id = fin;
  update public.staff set name = 'Ioana Petrescu', title = 'Intrări · voluntar', email = coalesce(email, 'ioana.petrescu@nibiru.example') where id = ioa;
  update public.staff set name = 'Radu Ionescu', title = 'Coordonator acces', email = coalesce(email, 'radu.ionescu@securpro.example'), languages = '{ro,en}',
    licences = '[{"name":"Atestat agent de securitate","expires":"2027-03-31"}]'::jsonb where id = rad;
  update public.staff set name = 'Bianca Stan', title = 'Admin Beach, Please! · acreditare', email = coalesce(email, 'bianca.stan@beachplease.example'), languages = '{ro,en,fr}' where id = bia;
  update public.staff set name = 'Elena Vasile', title = 'Poarta Nord', email = coalesce(email, 'elena.vasile@securpro.example') where id = ele;
  update public.staff set name = 'Paul Georgescu', title = 'Poarta Sud', email = coalesce(email, 'paul.georgescu@securpro.example') where id = pau;
  update public.staff set name = 'Vlad Munteanu', title = 'Intrarea VIP', email = coalesce(email, 'vlad.munteanu@securpro.example') where id = vla;

  vic := public._showcase_person('Victor Enache', 'manager', 'Manager zona Main Stage', 'staff', 'Beach, Please!', own, '0700 000 121', '{ro,en}');
  oan := public._showcase_person('Oana Florea', 'manager', 'Manager zona Camping', 'staff', 'Beach, Please!', own, '0700 000 122', '{ro,en}');
  irn := public._showcase_person('Irina Constantin', 'ops', 'Coordonator Porțile Sud', 'contractor', 'SecurPro SRL', man, '0700 000 131', '{ro,en}');
  cri := public._showcase_person('Cristian Pavel', 'ops', 'Coordonator acces NIBIRU', 'staff', 'NIBIRU', man, '0700 000 132');
  mar := public._showcase_person('Maria Ionescu', 'gate', 'Poarta Nord', 'contractor', 'SecurPro SRL', rad, '0700 000 141');
  tud := public._showcase_person('Tudor Văduva', 'gate', 'Poarta Nord', 'contractor', 'SecurPro SRL', rad, '0700 000 142');
  cos := public._showcase_person('Cosmin Lazăr', 'gate', 'Poarta Sud', 'contractor', 'SecurPro SRL', irn, '0700 000 143');
  ali := public._showcase_person('Alina Radu', 'gate', 'Poarta Sud', 'contractor', 'SecurPro SRL', irn, '0700 000 144', '{ro,en}');
  ste := public._showcase_person('Ștefan Ilie', 'gate', 'Intrarea VIP', 'contractor', 'SecurPro SRL', rad, '0700 000 145', '{ro,en}');
  lar := public._showcase_person('Larisa Moldovan', 'gate', 'Camping', 'contractor', 'SecurPro SRL', rad, '0700 000 146');
  geo := public._showcase_person('George Neagu', 'gate', 'Intrarea staff', 'contractor', 'SecurPro SRL', rad, '0700 000 147');
  dar := public._showcase_person('Daria Pop', 'gate', 'Voluntar · intrări', 'volunteer', 'Voluntari NIBIRU', rad, '0700 000 151', '{ro,en}');
  mat := public._showcase_person('Matei Sandu', 'gate', 'Voluntar · intrări', 'volunteer', 'Voluntari NIBIRU', rad, '0700 000 152');
  alx := public._showcase_person('Alex Toma', 'gate', 'Intrarea principală', 'volunteer', 'Voluntari NIBIRU', cri, '0700 000 161');
  dia := public._showcase_person('Diana Rusu', 'gate', 'Intrarea principală', 'volunteer', 'Voluntari NIBIRU', cri, '0700 000 162');
  ana := public._showcase_person('Ana Neagu', 'gate', 'Intrarea VIP', 'volunteer', 'Voluntari NIBIRU', cri, '0700 000 163');
  update public.staff set licences = '[{"name":"Atestat agent de securitate","expires":"2027-01-15"}]'::jsonb where id = mar and licences = '[]'::jsonb;
  update public.staff set licences = '[{"name":"Atestat agent de securitate","expires":"2028-05-01"}]'::jsonb where id in (tud, cos, ali, ste) and licences = '[]'::jsonb;
  update public.staff set licences = '[{"name":"Prim ajutor","expires":"2027-09-30"}]'::jsonb where id = dar and licences = '[]'::jsonb;

  perform public._showcase_join(bp, vic, 'Sebastian'); perform public._showcase_join(bp, oan, 'Sebastian');
  perform public._showcase_join(bp, irn, 'Andreea Marin');
  foreach sid in array array[mar, tud, ste, lar, geo, dar, mat] loop perform public._showcase_join(bp, sid, 'Radu Ionescu'); end loop;
  foreach sid in array array[cos, ali] loop perform public._showcase_join(bp, sid, 'Irina Constantin'); end loop;
  perform public._showcase_join(sun, dar, 'Radu Ionescu'); perform public._showcase_join(sun, mat, 'Radu Ionescu');
  foreach sid in array array[cri, alx, dia, ana] loop
    perform public._showcase_join(ber, sid, 'Andreea Marin'); perform public._showcase_join(stu, sid, 'Andreea Marin'); perform public._showcase_join(sil, sid, 'Andreea Marin');
  end loop;

  -- BP teams: the new people in the teams that hold their gates
  insert into public.team_members(team_id, staff_id, lead)
  select t.id, x.sid, x.lead from public.teams t join (values ('Porțile Nord', mar, false), ('Porțile Nord', tud, false), ('Tura A (12–18)', mar, false),
      ('Tura B (18–02)', tud, true), ('Porțile Sud', irn, true), ('Porțile Sud', cos, false), ('Porțile Sud', ali, false), ('Intrarea VIP', ste, true),
      ('Producție', geo, true), ('Securitate și acces', irn, false)) as x(team, sid, lead) on x.team = t.name
  where t.event_id = bp and x.sid is not null
  on conflict (team_id, staff_id) do nothing;
  -- BP shifts, day 1 and 2: the people on their gates (each person on one gate at a time)
  insert into public.shift_posts(shift_id, staff_id, placed_by)
  select sh2.id, x.sid, 'Radu Ionescu' from public.gate_shifts sh2
  join (values ('n1', '15:00'::time, mar), ('n1', '21:00'::time, tud), ('n2', '15:00'::time, ele), ('n2', '21:00'::time, dar), ('n3', '21:00'::time, mat),
      ('s1', '15:00'::time, cos), ('s2', '15:00'::time, ali), ('s1', '21:00'::time, pau), ('vip', '15:00'::time, ste), ('camp', '08:00'::time, lar),
      ('staff', '08:00'::time, geo)) as x(gate, starts, sid) on x.gate = sh2.gate_key and x.starts = sh2.starts
  where sh2.event_id = bp and sh2.day_no in (1, 2) and x.sid is not null
  on conflict do nothing;

  -- ---------------------------------------------------------------- 2. the listed events: sale dates, briefs, plans in progress
  update public.events set golive_at = timestamptz '2026-10-02 10:00+03', announced_at = coalesce(announced_at, timestamptz '2026-09-15 12:00+03')
    where id = bp and golive_at > timestamptz '2026-10-02 10:00+03';
  update public.events set golive_at = timestamptz '2026-10-20 12:00+03', announced_at = coalesce(announced_at, timestamptz '2026-10-10 12:00+03')
    where id = sun and golive_at > timestamptz '2026-10-20 12:00+03';
  update public.events set golive_at = timestamptz '2026-11-05 12:00+02', announced_at = coalesce(announced_at, timestamptz '2026-10-30 12:00+02')
    where id = ber and golive_at > timestamptz '2026-11-05 12:00+02';
  update public.events set golive_at = timestamptz '2026-11-08 12:00+02', announced_at = coalesce(announced_at, timestamptz '2026-11-01 12:00+02')
    where id = stu and golive_at > timestamptz '2026-11-08 12:00+02';
  update public.events set golive_at = timestamptz '2026-11-12 12:00+02', announced_at = coalesce(announced_at, timestamptz '2026-11-06 12:00+02')
    where id = sil and golive_at > timestamptz '2026-11-12 12:00+02';

  insert into public.event_briefs(event_id, audience, goals, priority, revenue_target, sellout_by, staff_budget, notes, updated_by, updated_at)
  select x.eid, x.aud, x.goals, x.pri, x.rev, x.sell::date, x.budget, x.notes, x.who, x.at::timestamptz
  from (values
    (bp, 'Fani de hip-hop 18–30, din România și din diaspora; un sfert vin din străinătate', 'Abonamentele sold out până la 30 aprilie; niciun bilet fals la porți',
     'fairness', 24500000, '2027-04-30', 170, 'Camping limitat la 8.000 de locuri; Golden Circle are intrare separată', 'Bianca Stan', '2026-09-16 11:00+03'),
    (sun, 'Studenți și tineri profesioniști 20–30, weekend la mare', 'Sală plină cu o săptămână înainte; Fan Pit epuizat din prima lună',
     'experience', 105000, '2027-07-10', 12, null, 'Andreea Marin', '2026-10-12 15:20+03'),
    (ber, 'Localnici și turiști 25–45 care vin pentru muzică live', '1.500 de oameni într-o vineri; mesele vândute cu două săptămâni înainte',
     'revenue', 28000, '2027-07-17', 6, 'Mesele se vând doar câte 4', 'Andreea Marin', '2026-11-02 10:05+02'),
    (stu, 'Fani de comedie 20–40 din oraș', 'Sală plină; revânzare doar la prețul oficial', 'fairness', 2500, '2027-07-01', 2, null, 'Andreea Marin', '2026-11-03 09:40+02'),
    (sil, 'Turiști pe promenadă, 18–35', 'Toate cele 400 de căști închiriate', 'experience', 2000, '2027-08-10', 3, 'Căștile se predau la ieșire', 'Andreea Marin', '2026-11-07 17:30+02')
  ) as x(eid, aud, goals, pri, rev, sell, budget, notes, who, at)
  where x.eid is not null
  on conflict (event_id) do nothing;

  -- sessions for the steps that go through the console's own functions (removed at the end)
  insert into public.staff_sessions(token, staff_id, expires_at) values
    ('showcase-' || md5(random()::text), own, now() + interval '10 minutes') returning token into s_own;
  insert into public.staff_sessions(token, staff_id, expires_at) values ('showcase-' || md5(random()::text), man, now() + interval '10 minutes') returning token into s_man;
  insert into public.staff_sessions(token, staff_id, expires_at) values ('showcase-' || md5(random()::text), bia, now() + interval '10 minutes') returning token into s_bia;
  insert into public.staff_sessions(token, staff_id, expires_at) values ('showcase-' || md5(random()::text), rad, now() + interval '10 minutes') returning token into s_rad;
  -- next year's edition, as a private draft (copied before this year's own steps and dates are added)
  if bp is not null and not exists (select 1 from public.events where copied_from = bp) then
    perform public.console_event_copy(s_bia, 'beach-please-2027', 'Beach, Please! 2028');
  end if;

  -- the plan: what was done by hand, by whom; due dates; steps in progress or blocked
  insert into public.event_tasks(event_id, key, done, done_by, done_at, assignee, due_on, state, updated_at)
  select x.eid, x.k, x.done, x.who, x.at::timestamptz, x.asg, x.due::date, x.st, now()
  from (values
    (bp, 'publish', true, 'Bianca Stan', '2026-10-02 10:00+03', null::uuid, null, null),
    (bp, 'gate_sync', false, null, null, rad, '2027-07-06', null),
    (bp, 'day_of', false, null, null, rad, '2027-07-07', null),
    (bp, 'payouts', false, null, null, fin, '2027-07-25', null),
    (bp, 'gate_team', false, null, null, rad, '2027-05-31', 'doing'),
    (bp, 'ops_lead', false, null, null, man, '2027-03-15', 'doing'),
    (sun, 'publish', true, 'Andreea Marin', '2026-10-20 12:00+03', null, null, null),
    (sun, 'gate_sync', false, null, null, rad, '2027-07-16', null),
    (ber, 'publish', true, 'Andreea Marin', '2026-11-05 12:00+02', null, null, null),
    (stu, 'publish', true, 'Andreea Marin', '2026-11-08 12:00+02', null, null, null),
    (sil, 'publish', true, 'Andreea Marin', '2026-11-12 12:00+02', null, null, null)
  ) as x(eid, k, done, who, at, asg, due, st)
  where x.eid is not null
  on conflict (event_id, key) do update set done = excluded.done, done_by = excluded.done_by, done_at = excluded.done_at,
    assignee = coalesce(public.event_tasks.assignee, excluded.assignee), due_on = coalesce(public.event_tasks.due_on, excluded.due_on),
    state = coalesce(public.event_tasks.state, excluded.state)
  where not public.event_tasks.done;

  -- the team's own steps (only when the event has none yet)
  insert into public.event_steps(event_id, title, why, role, phase, section, due_on, done, done_by, done_at, assignee, state, created_by, created_by_id, created_at)
  select x.eid, x.title, x.why, x.role, x.phase, x.sec, x.due::date, x.done, x.dby, x.dat::timestamptz, x.asg, x.st, x.who, x.whoid, x.at::timestamptz
  from (values
    (bp, 'Contract cu firma de pază pentru 2027', 'Fără contract semnat nu putem bloca cei 150 de oameni la porți.', 'manager', 'echipa', 'echipa', '2026-11-20', false, null, null, man, 'blocked', 'Bianca Stan', bia, '2026-10-05 10:00+03'),
    (bp, 'Avizul ISU pentru planul de evacuare', null, 'manager', 'pregatire', 'harta', '2027-04-15', false, null, null, vic, null, 'Bianca Stan', bia, '2026-10-05 10:05+03'),
    (bp, 'Brățări RFID: oferta finală', 'Trei furnizori, decizie până în februarie.', 'manager', 'pregatire', 'plan', '2027-02-01', false, null, null, oan, 'doing', 'Andreea Marin', man, '2026-10-20 16:30+03'),
    (bp, 'Instruirea scanerelor (două sesiuni)', null, 'ops', 'echipa', 'poarta', '2027-06-25', false, null, null, rad, null, 'Radu Ionescu', rad, '2026-11-03 09:00+02'),
    (bp, 'Raportul de vânzări pentru T1', null, 'finance', 'vanzare', 'bani', '2027-04-05', false, null, null, fin, null, 'Mihai Dobre', fin, '2026-11-10 12:00+02'),
    (bp, 'Lista de presă aprobată', null, 'manager', 'vanzare', 'acreditari', '2026-11-25', true, 'Bianca Stan', '2026-11-24 18:10+02', bia, null, 'Bianca Stan', bia, '2026-11-01 11:00+02'),
    (sun, 'Line-up complet anunțat', 'Al doilea val de bilete pornește după anunț.', 'manager', 'vanzare', 'plan', '2026-12-10', false, null, null, man, 'doing', 'Andreea Marin', man, '2026-10-21 10:00+03'),
    (sun, 'Contract sonorizare și lumini', null, 'manager', 'pregatire', 'plan', '2026-11-15', true, 'Andreea Marin', '2026-11-14 13:00+02', man, null, 'Andreea Marin', man, '2026-10-21 10:05+03'),
    (ber, 'Meniul serii cu partenerul de bere', null, 'manager', 'pregatire', 'plan', '2027-05-01', false, null, null, man, null, 'Andreea Marin', man, '2026-11-05 13:00+02')
  ) as x(eid, title, why, role, phase, sec, due, done, dby, dat, asg, st, who, whoid, at)
  where x.eid is not null and not exists (select 1 from public.event_steps es where es.event_id = x.eid and es.title = x.title);

  insert into public.step_comments(event_id, key, staff_id, author, body, created_at)
  select x.eid, x.k, x.sid, x.who, x.body, x.at::timestamptz from (values
    (bp, 'gate_team', rad, 'Radu Ionescu', 'Avem 20 din cei 152 de scaneri. SecurPro trimite lista completă până pe 15 decembrie.', '2026-11-21 09:12+02'),
    (bp, 'ops_lead', man, 'Andreea Marin', 'Irina preia Porțile Sud. Mai căutăm patru coordonatori pentru Nord și camping.', '2026-11-18 17:40+02'),
    (sun, 'gate_sync', rad, 'Radu Ionescu', 'Telefoanele de poartă vin de la SecurPro, câte unul pe intrare.', '2026-11-12 10:00+02')
  ) as x(eid, k, sid, who, body, at)
  where x.eid is not null and not exists (select 1 from public.step_comments c2 where c2.event_id = x.eid and c2.body = x.body);
  insert into public.step_comments(event_id, key, staff_id, author, body, created_at)
  select es.event_id, 'c-' || es.id, x.sid, x.who, x.body, x.at::timestamptz
  from public.event_steps es join (values
    ('Contract cu firma de pază pentru 2027', bia, 'Bianca Stan', 'Oferta SecurPro e cu 18% peste anul trecut. Am cerut o variantă revizuită.', '2026-11-12 14:05+02'),
    ('Contract cu firma de pază pentru 2027', man, 'Andreea Marin', 'Așteptăm oferta revizuită până vineri. Dacă nu vine, deschidem licitația.', '2026-11-19 11:30+02'),
    ('Brățări RFID: oferta finală', oan, 'Oana Florea', 'Două oferte primite, a treia vine luni.', '2026-11-16 16:20+02')
  ) as x(title, sid, who, body, at) on x.title = es.title
  where es.event_id = bp and not exists (select 1 from public.step_comments c2 where c2.event_id = bp and c2.body = x.body);

  -- BP credentials: the vendors' and artists' people (each one only once)
  insert into public.credentials(event_id, type_id, holder_name, company, status, version, seed, token, note, requested_by, requested_by_name, decided_by, decided_at, created_at)
  select bp, ct.id, x.holder, x.co, 'issued', 1, encode(gen_random_bytes(16), 'hex'), encode(gen_random_bytes(12), 'hex'), x.note,
         x.rq, x.rqn, 'Bianca Stan', x.at::timestamptz + interval '1 day', x.at::timestamptz
  from (values
    ('crew', 'Sorin Badea', 'RigTeam SRL', 'montaj scenă', man, 'Andreea Marin', '2026-11-02 10:00+02'),
    ('crew', 'Marius Ene', 'RigTeam SRL', 'montaj scenă', man, 'Andreea Marin', '2026-11-02 10:00+02'),
    ('crew', 'Ionuț Petcu', 'RigTeam SRL', 'montaj scenă', man, 'Andreea Marin', '2026-11-02 10:00+02'),
    ('crew', 'Adi Mocanu', 'LightWorks SRL', 'lumini', man, 'Andreea Marin', '2026-11-02 10:00+02'),
    ('crew', 'Paula Grigore', 'Sound Pro SRL', 'sunet', man, 'Andreea Marin', '2026-11-04 15:00+02'),
    ('crew', 'Dragoș Nica', 'Sound Pro SRL', 'sunet', man, 'Andreea Marin', '2026-11-04 15:00+02'),
    ('security', 'Laurențiu Chiriac', 'SecurPro SRL', null, rad, 'Radu Ionescu', '2026-11-06 09:30+02'),
    ('security', 'Florentina Albu', 'SecurPro SRL', null, rad, 'Radu Ionescu', '2026-11-06 09:30+02'),
    ('security', 'Emil Rotaru', 'SecurPro SRL', null, rad, 'Radu Ionescu', '2026-11-06 09:30+02'),
    ('security', 'Cătălin Bucur', 'SecurPro SRL', null, rad, 'Radu Ionescu', '2026-11-06 09:30+02'),
    ('medical', 'Dr. Ilinca Matei', 'MedEvent SRL', 'punct medical Nord', man, 'Andreea Marin', '2026-11-08 12:00+02'),
    ('medical', 'Sabina Costache', 'MedEvent SRL', 'punct medical Sud', man, 'Andreea Marin', '2026-11-08 12:00+02'),
    ('press', 'Andra Vlase', 'Revista Urban', null, bia, 'Bianca Stan', '2026-11-20 10:00+02'),
    ('press', 'Tiberiu Manea', 'Radio Litoral', null, bia, 'Bianca Stan', '2026-11-20 10:00+02'),
    ('volunteer', 'Bianca Neagoe', 'Voluntari NIBIRU', 'info point', rad, 'Radu Ionescu', '2026-11-15 18:00+02'),
    ('volunteer', 'Rareș Diaconu', 'Voluntari NIBIRU', 'info point', rad, 'Radu Ionescu', '2026-11-15 18:00+02'),
    ('vipguest', 'Cezar Lungu', 'Partener principal', null, bia, 'Bianca Stan', '2026-11-22 13:00+02')
  ) as x(tkey, holder, co, note, rq, rqn, at)
  join public.credential_types ct on ct.event_id = bp and ct.key = x.tkey
  where bp is not null and not exists (select 1 from public.credentials c3 where c3.event_id = bp and c3.holder_name = x.holder);

  -- BP: the general access price moves in waves (early bird until mid-December)
  select * into tt from public.ticket_types where event_id = bp and name = 'General Access';
  if tt.id is not null and not exists (select 1 from public.price_waves w where w.ticket_type_id = tt.id) then
    insert into public.price_waves(ticket_type_id, ord, label, price, until_sold, until_on, until_at) values
      (tt.id, 1, 'Early bird', 159, null, '2026-12-15', timestamptz '2026-12-15 23:59:59+03'),
      (tt.id, 2, 'Valul 2', 179, null, '2027-03-31', timestamptz '2027-03-31 23:59:59+03'),
      (tt.id, 3, 'Final', 199, null, null, null);
    update public.ticket_types set price = 159 where id = tt.id;
  end if;

  -- ---------------------------------------------------------------- 3. a past event, from sale to settlement: Halloween la NIBIRU
  select id into hw from public.events where slug = 'halloween-nibiru-2026';
  if hw is null then
    insert into public.events(slug, name, subtitle, venue, starts_at, ends_at, kind, accent, description, golive_at, admit_per_sec, admit_burst,
      max_per_person, resale_cap_pct, fee_platform_pct, fee_org_pct, listed, scale, brand_id, created_by, created_at, announced_at, resale_enabled)
    values ('halloween-nibiru-2026', 'Halloween la NIBIRU', 'Costume, trei DJ și petrecere până dimineața', 'NIBIRU, Costinești',
      hw_start, timestamptz '2026-11-01 05:00+02', 'Petrecere', '#FF7A1A',
      'Noaptea de Halloween la NIBIRU: trei DJ, concurs de costume cu premii și bar deschis până la 5 dimineața. Intrarea VIP Lounge include o băutură de întâmpinare.',
      hw_live, 3, 20, 6, 120, 3, 5, false, 'medium', nib, 'Andreea Marin', timestamptz '2026-09-14 10:00+03', timestamptz '2026-09-14 10:00+03', true)
    returning id into hw;
    update public.event_days set opens = '20:30', closes = '05:00' where event_id = hw;
    update public.event_areas set name = 'Sala principală', capacity = 1400 where event_id = hw and key = 'locatie';
    insert into public.event_areas(event_id, key, name, kind, capacity, sort) values (hw, 'vip', 'VIP Lounge', 'premium', 120, 1) on conflict do nothing;
    insert into public.event_gates(event_id, key, name, area_key, group_key, group_name, kind, opens, closes, sort) values
      (hw, 'vip', 'Intrarea VIP', 'vip', 'vip', 'VIP', 'vip', '20:30', '03:00', 1),
      (hw, 'staff', 'Intrarea staff', 'locatie', 'staff', 'Staff', 'staff', '18:00', '06:00', 2) on conflict do nothing;
    update public.event_gates set opens = '20:30', closes = '03:00' where event_id = hw and key = 'intrare';
    insert into public.ticket_types(event_id, name, description, price, capacity, sort) values
      (hw, 'Early Bird', 'Primele 300 de bilete', 15, 300, 0),
      (hw, 'Acces General', 'Intrare în sala principală', 20, 1100, 1),
      (hw, 'VIP Lounge', 'Lounge separat și o băutură de întâmpinare', 45, 120, 2);
    update public.ticket_grants g set areas = '{locatie,vip}' from public.ticket_types t where t.id = g.type_id and t.event_id = hw and t.name = 'VIP Lounge';
    insert into public.event_briefs(event_id, audience, goals, priority, revenue_target, sellout_by, staff_budget, updated_by, updated_at)
    values (hw, 'Studenți și tineri 18–28 din Constanța și București', 'Sold out; nicio coadă mai lungă de 10 minute la intrare', 'experience', 30000, '2026-10-30', 8,
      'Andreea Marin', timestamptz '2026-09-14 10:20+03') on conflict do nothing;
    insert into public.gate_shifts(event_id, gate_key, day_no, starts, ends, need) values
      (hw, 'intrare', 1, '20:30', '01:00', 3), (hw, 'intrare', 1, '01:00', '05:00', 2), (hw, 'vip', 1, '20:30', '03:00', 1), (hw, 'staff', 1, '18:00', '05:00', 1)
      on conflict do nothing;
  end if;
  select id into hw_ga from public.ticket_types where event_id = hw and name = 'Acces General';
  select id into hw_vip from public.ticket_types where event_id = hw and name = 'VIP Lounge';
  perform public._showcase_join(hw, man, 'Andreea Marin', '2026-09-01', null);
  perform public._showcase_join(hw, cri, 'Andreea Marin', '2026-09-01', '2026-11-05');
  foreach sid in array array[alx, dia, ana] loop perform public._showcase_join(hw, sid, 'Cristian Pavel', '2026-10-01', '2026-11-02'); end loop;
  insert into public.shift_posts(shift_id, staff_id, placed_by, checked_in_at)
  select sh2.id, x.sid, 'Cristian Pavel', timestamptz '2026-10-31 20:00+02' + x.m * interval '1 minute'
  from public.gate_shifts sh2 join (values ('intrare', '20:30'::time, alx, 12), ('intrare', '20:30'::time, dia, 15), ('intrare', '20:30'::time, cri, 9),
      ('intrare', '01:00'::time, alx, 298), ('intrare', '01:00'::time, dia, 301), ('vip', '20:30'::time, ana, 18)) as x(gate, starts, sid, m)
    on x.gate = sh2.gate_key and x.starts = sh2.starts
  where sh2.event_id = hw and x.sid is not null
  on conflict do nothing;

  -- the sales (only when the event has none: reset-demo wipes purchases, this puts them back)
  if hw is not null and not exists (select 1 from public.orders where event_id = hw) then
    for tt in select * from public.ticket_types where event_id = hw order by sort loop
      n := case tt.sort when 0 then 300 when 1 then 1068 else 116 end;
      j := 0;
      while j < n loop
        q := least(n - j, (array[1, 1, 2, 2, 2, 2, 3, 4])[1 + floor(random() * 8)::int]);
        i := i + 1;
        nm := fn[1 + floor(random() * 40)::int] || ' ' || ln[1 + floor(random() * 40)::int];
        at := case when tt.sort = 0 then hw_live + random() * interval '3 days'                      -- early bird gone in three days
                   when random() < 0.3 then hw_start - interval '2 hours' - random() * interval '6 days' -- the last week
                   else hw_live + interval '3 days' + random() * (hw_start - hw_live - interval '9 days') end;
        tok := 'showcase-hw-' || i;
        insert into public.orders(event_id, token, buyer_name, total, card_last4, created_at)
          values (hw, tok, nm, tt.price * q, lpad((1000 + floor(random() * 8999))::int::text, 4, '0'), at) returning id into oid;
        insert into public.tickets(serial, event_id, order_id, ticket_type_id, face_value, holder_name, holder_dob, owner_token, seed, created_at)
        select 'HW-' || upper(substr(md5(tok || '-' || g), 1, 10)), hw, oid, tt.id, tt.price,
               case when g = 1 then nm else fn[1 + floor(random() * 40)::int] || ' ' || ln[1 + floor(random() * 40)::int] end,
               date '1986-01-01' + floor(random() * 7300)::int, tok, encode(gen_random_bytes(16), 'hex'), at
        from generate_series(1, q) g
        on conflict (serial) do nothing;
        j := j + q;
      end loop;
    end loop;
    update public.ticket_types t set sold = (select count(*) from public.tickets k where k.ticket_type_id = t.id) where t.event_id = hw;
    -- 41 tickets changed hands at the resale (cap 120%, fees 5% + 3% from the seller); the buyer's ticket is reissued
    i := 0;
    for r in select k.* from public.tickets k where k.event_id = hw and k.ticket_type_id = hw_ga order by random() limit 41 loop
      i := i + 1;
      pr := r.face_value + (array[0, 0, 1, 2, 2, 3, 4])[1 + floor(random() * 7)::int];
      at := timestamptz '2026-10-22 12:00+03' + random() * interval '8 days';
      tok := 'showcase-hwr-' || i;
      insert into public.resale_listings(ticket_id, event_id, ticket_type_id, seller_token, min_price, cap_price, price, status, ends_at, winner_token,
        final_price, fee_platform, fee_org, seller_payout, listed_at, created_at, closed_at)
      values (r.id, hw, r.ticket_type_id, r.owner_token, pr, floor(r.face_value * 1.2), pr, 'sold', hw_start - interval '2 hours', tok,
        pr, round(pr * 0.03, 2), round(pr * 0.05, 2), pr - round(pr * 0.03, 2) - round(pr * 0.05, 2), at - random() * interval '2 days', at - interval '2 days', at);
      update public.tickets set version = 2, owner_token = tok, holder_name = fn[1 + floor(random() * 40)::int] || ' ' || ln[1 + floor(random() * 40)::int],
        holder_dob = null, seed = encode(gen_random_bytes(16), 'hex') where id = r.id;
    end loop;
    -- the night: 92% came, most between 22:00 and midnight
    update public.tickets set status = 'checked_in',
      checked_in_at = timestamptz '2026-10-31 20:30+02' + ((random() + random() + random()) / 3) * interval '5 hours',
      entry_gate = case when ticket_type_id = hw_vip then 'vip' else 'intrare' end
    where event_id = hw and random() < 0.92;
  end if;
  if hw is not null then
    insert into public.event_tasks(event_id, key, done, done_by, done_at, updated_at) values
      (hw, 'publish', true, 'Andreea Marin', hw_live, hw_live), (hw, 'gate_sync', true, 'Cristian Pavel', timestamptz '2026-10-31 19:40+02', now()),
      (hw, 'day_of', true, 'Andreea Marin', timestamptz '2026-11-01 05:20+02', now()), (hw, 'payouts', true, 'Mihai Dobre', timestamptz '2026-11-04 11:20+02', now())
    on conflict (event_id, key) do update set done = true, done_by = excluded.done_by, done_at = excluded.done_at;
    -- the night's alerts and incidents
    if not exists (select 1 from public.staff_requests where event_id = hw) then
      insert into public.staff_requests(kind, event_id, requested_by, approver, title, note, status, decided_by, decided_at, acked_at, acked_by, created_at) values
        ('alert', hw, alx, cri, 'Coadă mare · Intrarea principală', 'Coada ajunge la parcare', 'done', 'Cristian Pavel', timestamptz '2026-10-31 23:21+02',
         timestamptz '2026-10-31 22:59+02', 'Cristian Pavel', timestamptz '2026-10-31 22:58+02'),
        ('alert', hw, ana, cri, 'Ajutor · Intrarea VIP', 'Un invitat fără bilet insistă să intre', 'done', 'Cristian Pavel', timestamptz '2026-10-31 23:52+02',
         timestamptz '2026-10-31 23:46+02', 'Cristian Pavel', timestamptz '2026-10-31 23:45+02');
    end if;
    if not exists (select 1 from public.incidents where event_id = hw) then
      insert into public.incidents(event_id, kind, severity, gate_key, title, notes, state, assignee, created_by, created_at, resolved_at, timeline) values
        (hw, 'fake_ticket', 'medium', 'intrare', 'Bilet fals la Intrarea principală', 'Captură de ecran a unui bilet cumpărat de pe un grup de Facebook. Refuzat; persoana a cumpărat apoi de la revânzare.',
         'resolved', cri, 'Alex Toma', timestamptz '2026-10-31 22:41+02', timestamptz '2026-10-31 22:52+02',
         '[{"what":"Deschis","by":"Alex Toma","at":"2026-10-31T20:41:00Z"},{"what":"Atribuit lui Cristian Pavel","by":"Alex Toma","at":"2026-10-31T20:42:00Z"},{"what":"Rezolvat","by":"Cristian Pavel","at":"2026-10-31T20:52:00Z"}]'),
        (hw, 'crowd', 'high', 'intrare', 'Coadă până la parcare', 'Am deschis a doua linie de scanare și am mutat un scanner de la VIP timp de 20 de minute.',
         'resolved', man, 'Cristian Pavel', timestamptz '2026-10-31 23:00+02', timestamptz '2026-10-31 23:21+02',
         '[{"what":"Deschis din alerta de la poartă","by":"Cristian Pavel","at":"2026-10-31T21:00:00Z"},{"what":"Escaladat la Andreea Marin","by":"Cristian Pavel","at":"2026-10-31T21:04:00Z"},{"what":"Rezolvat","by":"Andreea Marin","at":"2026-10-31T21:21:00Z"}]'),
        (hw, 'medical', 'low', 'vip', 'Un participant s-a simțit rău', 'Preluat de echipa medicală, a plecat acasă însoțit.', 'resolved', cri, 'Ana Neagu',
         timestamptz '2026-11-01 01:12+02', timestamptz '2026-11-01 01:30+02',
         '[{"what":"Deschis","by":"Ana Neagu","at":"2026-10-31T23:12:00Z"},{"what":"Rezolvat","by":"Cristian Pavel","at":"2026-10-31T23:30:00Z"}]');
    end if;
    -- the settlement, frozen by finance three days later
    if not exists (select 1 from public.event_statements where event_id = hw) then
      insert into public.event_statements(event_id, frozen_at, frozen_by, snapshot)
      select hw, timestamptz '2026-11-04 11:20+02', 'Mihai Dobre', public._statement(ev) from public.events ev where ev.id = hw;
    end if;
    update public.events set settled_at = timestamptz '2026-11-04 11:20+02' where id = hw and settled_at is null;
  end if;

  -- ---------------------------------------------------------------- 4. requests waiting for someone (through the console's own functions)
  -- notifications made while seeding so far are history: read, and spread over the last weeks; what follows waits for someone
  update public.notifications set read_at = coalesce(read_at, now()), ack_at = case when critical then coalesce(ack_at, now()) end,
    created_at = now() - random() * interval '20 days'
    where created_at >= t_start;
  -- Andreea's price change on the VIP pass waits for the brand admin (policy: over 10%)
  if bp is not null and not exists (select 1 from public.staff_requests where event_id = bp and kind = 'approval' and status = 'open') then
    select * into tt from public.ticket_types where event_id = bp and name = 'VIP';
    if tt.id is not null then perform public.console_update_price(s_man, tt.id, tt.price + 40); end if;
  end if;
  -- two vendors' crew waiting for accreditation
  if bp is not null and not exists (select 1 from public.credentials where event_id = bp and holder_name = 'Robert Iancu') then
    perform public.console_cred_request(s_man, 'beach-please-2027', 'crew', 'Sound Pro SRL', '["Robert Iancu","Silviu Damian","Elisabeta Roman"]'::jsonb, 'echipa de sunet, ziua 1');
  end if;
  if bp is not null and not exists (select 1 from public.credentials where event_id = bp and holder_name = 'Nelu Ardeleanu') then
    perform public.console_cred_request(s_rad, 'beach-please-2027', 'security', 'SecurPro SRL', '["Nelu Ardeleanu","Valentin Cozma"]'::jsonb, null);
  end if;
  if not exists (select 1 from public.notifications where staff_id = man and title like 'Termen depășit: Contract cu firma de pază%' and read_at is null) then
    perform public._notify(man, 'deadline', 'Termen depășit: Contract cu firma de pază pentru 2027', 'Beach, Please! 2027 · termenul a fost 20 nov. 2026', '#/console/e/beach-please-2027/plan', bp);
  end if;
  if not exists (select 1 from public.notifications where staff_id = rad and title like 'Ți-a fost încredințat: Instruirea scanerelor%' and read_at is null) then
    perform public._notify(rad, 'assignment', 'Ți-a fost încredințat: Instruirea scanerelor (două sesiuni)', 'Beach, Please! 2027 · până pe 25 iun. 2027', '#/console/e/beach-please-2027/plan', bp);
  end if;
  if not exists (select 1 from public.notifications where staff_id = fin and title like 'Ți-a fost încredințat: Raportul de vânzări%' and read_at is null) then
    perform public._notify(fin, 'assignment', 'Ți-a fost încredințat: Raportul de vânzări pentru T1', 'Beach, Please! 2027 · până pe 5 apr. 2027', '#/console/e/beach-please-2027/plan', bp);
  end if;

  -- ---------------------------------------------------------------- 5. the audit log's history (once after each reset: the log is append-only)
  if not exists (select 1 from public.audit_log al where al.action = 'Eveniment publicat' and al.detail = 'Halloween la NIBIRU · mediu' and al.at < timestamptz '2026-09-15') then
    insert into public.audit_log(at, actor, role, action, detail, outcome, event_id, route)
    select x.at::timestamptz, x.actor, x.role, x.action, x.detail, x.outcome, x.eid, x.route from (values
      ('2026-09-14 10:02+03', 'Andreea Marin', 'manager', 'Eveniment publicat', 'Halloween la NIBIRU · mediu', 'allowed', hw, 'ecran'),
      ('2026-09-14 10:20+03', 'Andreea Marin', 'manager', 'Brief actualizat', 'Halloween la NIBIRU', 'allowed', hw, 'asistent'),
      ('2026-09-15 09:31+03', 'Andreea Marin', 'manager', 'Setări revânzare', 'Halloween la NIBIRU: pornită, plafon 120%', 'allowed', hw, 'ecran'),
      ('2026-09-15 12:05+03', 'Bianca Stan', 'manager', 'Eveniment anunțat', 'Beach, Please! 2027', 'allowed', bp, 'ecran'),
      ('2026-09-16 11:00+03', 'Bianca Stan', 'manager', 'Brief actualizat', 'Beach, Please! 2027', 'allowed', bp, 'ecran'),
      ('2026-09-18 14:40+03', 'Cristian Pavel', 'ops', 'Membru invitat', 'Alex Toma · Personal poartă · Halloween la NIBIRU', 'allowed', hw, 'ecran'),
      ('2026-09-18 14:42+03', 'Cristian Pavel', 'ops', 'Membru invitat', 'Diana Rusu · Personal poartă · Halloween la NIBIRU', 'allowed', hw, 'ecran'),
      ('2026-09-22 08:15+03', 'Sebastian', 'owner', 'Reguli brand', 'Beach, Please!: revânzare cel mult 120%, cel mult 4 bilete de persoană', 'allowed', null, 'ecran'),
      ('2026-10-02 10:00+03', 'Bianca Stan', 'manager', 'Start vânzare', 'Beach, Please! 2027 · cont + înscriere + tragere la sorți', 'allowed', bp, 'ecran'),
      ('2026-10-02 10:06+03', 'Bianca Stan', 'manager', 'Tragere la sorți invitații', 'Beach, Please! 2027: 12.000 de invitații', 'allowed', bp, 'ecran'),
      ('2026-10-05 10:00+03', 'Bianca Stan', 'manager', 'Pas adăugat în plan', 'Beach, Please! 2027: Contract cu firma de pază pentru 2027', 'allowed', bp, 'ecran'),
      ('2026-10-12 11:05+03', 'Mihai Dobre', 'finance', 'Încercare modificare preț', 'Halloween la NIBIRU · Acces General 20 → 25 €', 'denied', hw, 'ecran'),
      ('2026-10-12 15:20+03', 'Andreea Marin', 'manager', 'Brief actualizat', 'Sunset Session', 'allowed', sun, 'asistent'),
      ('2026-10-20 12:00+03', 'Andreea Marin', 'manager', 'Start vânzare', 'Sunset Session · coadă la start', 'allowed', sun, 'ecran'),
      ('2026-10-29 16:45+02', 'Andreea Marin', 'manager', 'Modificare preț', 'Halloween la NIBIRU · VIP Lounge 40 → 45 €', 'allowed', hw, 'ecran'),
      ('2026-10-31 19:40+02', 'Cristian Pavel', 'ops', 'Scanere sincronizate', 'Halloween la NIBIRU · 3 telefoane', 'allowed', hw, 'scanner'),
      ('2026-10-31 22:58+02', 'Alex Toma', 'gate', 'Alertă de la poartă', 'Halloween la NIBIRU: Coadă mare · Intrarea principală → Cristian Pavel', 'allowed', hw, 'scanner'),
      ('2026-10-31 23:00+02', 'Cristian Pavel', 'ops', 'Incident deschis', 'Halloween la NIBIRU: Coadă până la parcare', 'allowed', hw, 'ecran'),
      ('2026-11-01 05:20+02', 'Andreea Marin', 'manager', 'Pas bifat', 'Halloween la NIBIRU: Ziua evenimentului', 'allowed', hw, 'ecran'),
      ('2026-11-02 10:00+02', 'Andreea Marin', 'manager', 'Acreditări cerute', 'Beach, Please! 2027 · 4 × Crew producție · RigTeam SRL', 'allowed', bp, 'ecran'),
      ('2026-11-03 10:12+02', 'Bianca Stan', 'manager', 'Acreditări emise', 'Beach, Please! 2027 · 4 × Crew producție · RigTeam SRL', 'allowed', bp, 'ecran'),
      ('2026-11-04 11:20+02', 'Mihai Dobre', 'finance', 'Decont înghețat', 'Halloween la NIBIRU', 'allowed', hw, 'ecran'),
      ('2026-11-05 12:00+02', 'Andreea Marin', 'manager', 'Start vânzare', 'Seară live la Berăria NIBIRU · vânzare directă', 'allowed', ber, 'ecran'),
      ('2026-11-10 09:30+02', 'Bianca Stan', 'manager', 'Valuri de preț', 'Beach, Please! 2027 · General Access: Early bird 159 € → Valul 2 179 € → Final 199 €', 'allowed', bp, 'ecran'),
      ('2026-11-14 13:00+02', 'Andreea Marin', 'manager', 'Pas bifat', 'Sunset Session: Contract sonorizare și lumini', 'allowed', sun, 'ecran'),
      ('2026-11-18 17:40+02', 'Andreea Marin', 'manager', 'Membru invitat', 'Irina Constantin · Coordonator acces · Beach, Please! 2027', 'allowed', bp, 'ecran'),
      ('2026-11-21 09:12+02', 'Radu Ionescu', 'ops', 'Stare pas', 'Beach, Please! 2027: gate_team → în lucru', 'allowed', bp, 'ecran'),
      ('2026-11-24 18:10+02', 'Bianca Stan', 'manager', 'Acreditări emise', 'Beach, Please! 2027 · 2 × Presă', 'allowed', bp, 'ecran'),
      ('2026-11-26 21:03+02', 'Ioana Petrescu', 'gate', 'Încercare acces scanner la alt eveniment', 'Halloween la NIBIRU', 'denied', hw, 'scanner')
    ) as x(at, actor, role, action, detail, outcome, eid, route);
  end if;

  delete from public.staff_sessions where token like 'showcase-%';
  -- the demo market's sales, when it runs, spread over the weeks since each sale opened
  perform public._showcase_backdate();
  return jsonb_build_object('ok', true, 'people', (select count(*) from public.staff where active),
    'halloween_tickets', (select count(*) from public.tickets where event_id = hw), 'halloween_inside', (select count(*) from public.tickets where event_id = hw and status = 'checked_in'),
    'credentials', (select count(*) from public.credentials where event_id = bp), 'open_requests', (select count(*) from public.staff_requests where status = 'open'));
end $$;

-- ================================================================ permissions
revoke execute on function public._day_window(public.event_days), public._showcase_person(text, text, text, text, text, uuid, text, text[]),
  public._showcase_join(uuid, uuid, text, date, date), public._showcase_backdate(), public._showcase_seed() from public, anon, authenticated;
revoke execute on function public.console_event_update(text, text, jsonb), public.console_event_overview(text, text) from public;
grant execute on function public.console_event_update(text, text, jsonb), public.console_event_overview(text, text) to anon, authenticated;
