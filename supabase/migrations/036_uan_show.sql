-- UAN show control (13 Dec 2026, step 8 of the plan, first part): show day run from one board. The control room keeps a
-- site-wide log (site_log: what happened, where, how serious; anyone working the edition writes to it, from the screen; it is
-- never rewritten, a correction is a new line); incidents and gate alerts write themselves into it. People per area: counts
-- the stewards report (area_counts) against each area's capacity, beside the entries scanned at the area's gates; at 85% a
-- warning, at 95% the board says to hold the entries and the edition's managers hear it. Weather: readings the control room
-- enters from its anemometer and forecast (weather_readings) against the limits the edition sets from its suppliers' specs
-- (weather_limits: warn or stop, with what to do); crossing one writes the log and, at stop, tells the managers. console_show is
-- the board: the day's log, open incidents and alerts, areas, weather, the gates' totals and who is on post.

create table if not exists public.site_log (
  id bigserial primary key,
  event_id uuid not null references public.events(id) on delete cascade,
  at timestamptz not null default now(),
  category text not null check (category in ('info', 'crowd', 'safety', 'medical', 'security', 'weather', 'ops', 'lost')),
  severity text not null default 'info' check (severity in ('info', 'warn', 'critical')),
  area_key text, gate_key text,
  body text not null,
  by_id uuid references public.staff(id) on delete set null, by_name text,
  incident_id uuid references public.incidents(id) on delete set null,
  source text not null default 'screen' check (source in ('screen', 'telegram', 'system'))
);
create index if not exists site_log_event_idx on public.site_log(event_id, at desc);
create table if not exists public.area_counts (
  id bigserial primary key,
  event_id uuid not null references public.events(id) on delete cascade,
  area_key text not null,
  count int not null check (count >= 0),
  at timestamptz not null default now(),
  by_name text
);
create index if not exists area_counts_idx on public.area_counts(event_id, area_key, at desc);
create table if not exists public.weather_limits (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  metric text not null check (metric in ('wind', 'gust', 'rain', 'lightning', 'temp')),
  threshold numeric(6,1) not null,
  level text not null check (level in ('warn', 'stop')),
  action text not null,
  sort int not null default 0
);
create table if not exists public.weather_readings (
  id bigserial primary key,
  event_id uuid not null references public.events(id) on delete cascade,
  at timestamptz not null default now(),
  wind numeric(5,1), gust numeric(5,1), rain numeric(5,1), lightning numeric(6,1), temp numeric(4,1),
  note text,
  by_name text
);
create index if not exists weather_readings_idx on public.weather_readings(event_id, at desc);
alter table public.site_log enable row level security;
alter table public.area_counts enable row level security;
alter table public.weather_limits enable row level security;
alter table public.weather_readings enable row level security;
-- the log is written once (reset-demo empties it with nh.audit_wipe)
drop trigger if exists site_log_guard on public.site_log;
create or replace function public._site_log_guard()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('nh.audit_wipe', true), '') <> 'on' then raise exception 'site_log is append-only'; end if;
  return coalesce(new, old);
end $$;
create trigger site_log_guard before update on public.site_log for each row execute function public._site_log_guard();

-- ---------------------------------------------------------------- rights
-- writes to the log and reports counts: anyone working the edition but finance
create or replace function public._show_writes(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and s.role <> 'finance' and public._sees_event(s, p_event)
$$;
-- sets the limits and reads the board's controls: whoever runs the edition, the access coordinators, the security department's leads
create or replace function public._show_runs(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and public._sees_event(s, p_event) and (public._runs_event(s, p_event) or s.role = 'ops'
    or exists (select 1 from public.teams t where t.event_id = p_event and t.parent_id is null and t.name ilike '%securitate%' and public._dept_leads_any(s, t.id)))
$$;

-- a line the database writes itself
create or replace function public._slog(p_event uuid, p_cat text, p_sev text, p_body text, p_area text default null, p_gate text default null, p_inc uuid default null, p_by text default null)
returns void language sql security definer set search_path = public as $$
  insert into public.site_log(event_id, category, severity, body, area_key, gate_key, incident_id, by_name, source)
  values (p_event, p_cat, p_sev, left(p_body, 600), p_area, p_gate, p_inc, coalesce(split_part(p_by, ' ·', 1), 'UAN'), 'system')
$$;
-- the edition's managers hear what can't wait
create or replace function public._show_tell(p_event uuid, p_title text, p_body text, p_not uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare r record; e public.events;
begin
  select * into e from public.events where id = p_event;
  for r in select distinct st.id from public.event_staff es join public.staff st on st.id = es.staff_id where es.event_id = p_event and st.role = 'manager' and st.active and st.id is distinct from p_not loop
    perform public._notify(r.id, 'alert', p_title, e.name || ': ' || p_body, '#/e/' || e.slug || '/control', e.id, true);
  end loop;
end $$;

-- ---------------------------------------------------------------- writing
create or replace function public.show_log_add(p_session text, p_slug text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; cat text := coalesce(nullif(p->>'category', ''), 'info'); sev text := coalesce(nullif(p->>'severity', ''), 'info');
  body text := left(btrim(coalesce(p->>'body', '')), 600); ar text; gt text; lid bigint;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._show_writes(s, e.id) then return public._err('permission_denied'); end if;
  if public._lifecycle(e) in ('closed', 'settled') then return public._err('event_over'); end if;
  if cat not in ('info', 'crowd', 'safety', 'medical', 'security', 'weather', 'ops', 'lost') or sev not in ('info', 'warn', 'critical') or length(body) < 3 then return public._err('bad_input'); end if;
  select key into ar from public.event_areas where event_id = e.id and key = nullif(p->>'area', '');
  select key into gt from public.event_gates where event_id = e.id and key = nullif(p->>'gate', '');
  insert into public.site_log(event_id, category, severity, area_key, gate_key, body, by_id, by_name)
  values (e.id, cat, sev, ar, gt, body, s.id, split_part(s.name, ' ·', 1)) returning id into lid;
  if sev = 'critical' then perform public._show_tell(e.id, 'Jurnal: ' || left(body, 80), body, s.id); end if;
  return jsonb_build_object('ok', true, 'id', lid);
end $$;

-- a log line becomes an incident (assigned and followed on its own, 016)
create or replace function public.show_log_incident(p_session text, p_slug text, p_line bigint, p_kind text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; l public.site_log; res jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  select * into l from public.site_log where id = p_line and event_id = e.id;
  if l.id is null then return public._err('not_found'); end if;
  if l.incident_id is not null then return jsonb_build_object('ok', true, 'id', l.incident_id); end if;
  res := public.console_incident_save(p_session, p_slug, jsonb_build_object('kind', coalesce(nullif(p_kind, ''), case l.category when 'medical' then 'medical' when 'security' then 'security' when 'crowd' then 'crowd' else 'other' end),
    'severity', case l.severity when 'critical' then 'high' when 'warn' then 'medium' else 'low' end, 'gate', l.gate_key, 'title', left(l.body, 120), 'notes', l.body));
  -- the line points to its incident (the one correction a line takes; the incident's own line is written by its trigger)
  if coalesce((res->>'ok')::boolean, false) then
    perform set_config('nh.audit_wipe', 'on', true);
    update public.site_log set incident_id = (res->>'id')::uuid where id = l.id;
    perform set_config('nh.audit_wipe', '', true);
  end if;
  return res;
end $$;

create or replace function public.show_count(p_session text, p_slug text, p_area text, p_count int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; a public.event_areas; prev numeric; pct numeric;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._show_writes(s, e.id) then return public._err('permission_denied'); end if;
  if public._lifecycle(e) in ('closed', 'settled') then return public._err('event_over'); end if;
  select * into a from public.event_areas where event_id = e.id and key = p_area;
  if a.key is null or p_count is null or p_count < 0 or p_count > 1000000 then return public._err('bad_input'); end if;
  select c.count::numeric / nullif(a.capacity, 0) into prev from public.area_counts c where c.event_id = e.id and c.area_key = a.key order by c.at desc, c.id desc limit 1;
  insert into public.area_counts(event_id, area_key, count, by_name) values (e.id, a.key, p_count, split_part(s.name, ' ·', 1));
  pct := p_count::numeric / nullif(a.capacity, 0);
  -- crossing a threshold: the log says so; at 95% the managers hear it
  if pct >= 0.95 and coalesce(prev, 0) < 0.95 then
    perform public._slog(e.id, 'crowd', 'critical', a.name || ': ' || p_count || ' de oameni, ' || round(pct * 100) || '% din capacitate. Intrările în zonă se opresc.', a.key, null, null, s.name);
    perform public._show_tell(e.id, a.name || ' la ' || round(pct * 100) || '%', 'Intrările în zonă se opresc până scade sub 90%.', s.id);
  elsif pct >= 0.85 and coalesce(prev, 0) < 0.85 then
    perform public._slog(e.id, 'crowd', 'warn', a.name || ': ' || p_count || ' de oameni, ' || round(pct * 100) || '% din capacitate.', a.key, null, null, s.name);
  elsif pct < 0.9 and coalesce(prev, 0) >= 0.95 then
    perform public._slog(e.id, 'crowd', 'info', a.name || ': ' || p_count || ' de oameni, ' || round(pct * 100) || '%. Intrările se pot redeschide.', a.key, null, null, s.name);
  end if;
  return jsonb_build_object('ok', true, 'pct', round(coalesce(pct, 0) * 100));
end $$;

-- a weather reading, checked against the limits: what it crosses is written to the log; a stop tells the managers
create or replace function public.show_weather(p_session text, p_slug text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; w public.weather_readings; prev public.weather_readings; l record; v numeric; pv numeric; hit jsonb := '[]'::jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._show_runs(s, e.id) then return public._err('permission_denied'); end if;
  if public._lifecycle(e) in ('closed', 'settled') then return public._err('event_over'); end if;
  select * into prev from public.weather_readings where event_id = e.id order by at desc, id desc limit 1;
  begin
    insert into public.weather_readings(event_id, wind, gust, rain, lightning, temp, note, by_name)
    values (e.id, nullif(p->>'wind', '')::numeric, nullif(p->>'gust', '')::numeric, nullif(p->>'rain', '')::numeric, nullif(p->>'lightning', '')::numeric, nullif(p->>'temp', '')::numeric,
      nullif(left(btrim(coalesce(p->>'note', '')), 200), ''), split_part(s.name, ' ·', 1)) returning * into w;
  exception when others then return public._err('bad_input'); end;
  if coalesce(w.wind, w.gust, w.rain, w.lightning, w.temp) is null then delete from public.weather_readings where id = w.id; return public._err('bad_input'); end if;
  for l in select * from public.weather_limits where event_id = e.id order by level desc, sort loop
    v := case l.metric when 'wind' then w.wind when 'gust' then w.gust when 'rain' then w.rain when 'lightning' then w.lightning else w.temp end;
    pv := case l.metric when 'wind' then prev.wind when 'gust' then prev.gust when 'rain' then prev.rain when 'lightning' then prev.lightning else prev.temp end;
    -- lightning is a distance: closer than the limit is the danger
    if v is not null and (case when l.metric = 'lightning' then v <= l.threshold else v >= l.threshold end)
       and (pv is null or not (case when l.metric = 'lightning' then pv <= l.threshold else pv >= l.threshold end)) then
      hit := hit || jsonb_build_object('metric', l.metric, 'level', l.level, 'action', l.action);
      perform public._slog(e.id, 'weather', case l.level when 'stop' then 'critical' else 'warn' end,
        public._wx_label(l.metric) || ' ' || trim_scale(v) || ' ' || public._wx_unit(l.metric) || ' (limita ' || trim_scale(l.threshold) || '): ' || l.action, null, null, null, s.name);
      if l.level = 'stop' then perform public._show_tell(e.id, 'Vreme: ' || public._wx_label(l.metric) || ' ' || trim_scale(v) || ' ' || public._wx_unit(l.metric), l.action, s.id); end if;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'crossed', hit);
end $$;
create or replace function public._wx_label(m text) returns text language sql immutable as $$
  select case m when 'wind' then 'Vânt' when 'gust' then 'Rafale' when 'rain' then 'Ploaie' when 'lightning' then 'Fulgere la' else 'Temperatură' end $$;
create or replace function public._wx_unit(m text) returns text language sql immutable as $$
  select case m when 'wind' then 'm/s' when 'gust' then 'm/s' when 'rain' then 'mm/h' when 'lightning' then 'km' else '°C' end $$;

create or replace function public.show_limit_set(p_session text, p_slug text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; lid uuid; thr numeric;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._show_runs(s, e.id) then return public._err('permission_denied'); end if;
  if coalesce((p->>'remove')::boolean, false) then
    delete from public.weather_limits where id::text = p->>'id' and event_id = e.id;
    return jsonb_build_object('ok', true);
  end if;
  begin thr := round((p->>'threshold')::numeric, 1); exception when others then return public._err('bad_input'); end;
  if coalesce(p->>'metric', '') not in ('wind', 'gust', 'rain', 'lightning', 'temp') or coalesce(p->>'level', '') not in ('warn', 'stop') or thr is null or length(btrim(coalesce(p->>'action', ''))) < 3 then
    return public._err('bad_input');
  end if;
  if coalesce(p->>'id', '') <> '' then
    update public.weather_limits set metric = p->>'metric', threshold = thr, level = p->>'level', action = left(btrim(p->>'action'), 300) where id::text = p->>'id' and event_id = e.id returning id into lid;
  else
    insert into public.weather_limits(event_id, metric, threshold, level, action, sort)
    values (e.id, p->>'metric', thr, p->>'level', left(btrim(p->>'action'), 300), (select coalesce(max(sort), 0) + 1 from public.weather_limits where event_id = e.id)) returning id into lid;
  end if;
  perform public._audit_ev(s.name, s.role, 'Limită meteo', e.name || ': ' || public._wx_label(p->>'metric') || ' ' || trim_scale(thr) || ' ' || public._wx_unit(p->>'metric') || ' · ' || case p->>'level' when 'stop' then 'oprim' else 'atenție' end, 'allowed', e.id);
  return jsonb_build_object('ok', true, 'id', lid);
end $$;

-- incidents and gate alerts write themselves into the log
create or replace function public._log_incident()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public._slog(new.event_id, case new.kind when 'medical' then 'medical' when 'security' then 'security' when 'crowd' then 'crowd' else 'safety' end,
      case new.severity when 'high' then 'critical' when 'medium' then 'warn' else 'info' end, 'Incident deschis: ' || new.title, null, new.gate_key, new.id, new.created_by);
  elsif new.state is distinct from old.state then
    perform public._slog(new.event_id, case new.kind when 'medical' then 'medical' when 'security' then 'security' when 'crowd' then 'crowd' else 'safety' end, 'info',
      'Incident ' || case new.state when 'assigned' then 'dat lui ' || coalesce(split_part((select name from public.staff where id = new.assignee), ' ·', 1), '—')
        when 'escalated' then 'escaladat' when 'resolved' then 'rezolvat' else 'redeschis' end || ': ' || new.title, null, new.gate_key, new.id, public._actor_name());
  end if;
  return new;
end $$;
drop trigger if exists incidents_site_log on public.incidents;
create trigger incidents_site_log after insert or update of state on public.incidents for each row execute function public._log_incident();
create or replace function public._log_gate_alert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind <> 'alert' or new.event_id is null then return new; end if;
  if tg_op = 'INSERT' then
    perform public._slog(new.event_id, 'crowd', 'warn', 'Alertă de la poartă: ' || new.title || coalesce(' · ' || new.note, ''), null, null, null, (select name from public.staff where id = new.requested_by));
  elsif new.status is distinct from old.status and new.status <> 'open' then
    perform public._slog(new.event_id, 'crowd', 'info', 'Alertă preluată: ' || new.title, null, null, null, new.decided_by);
  end if;
  return new;
end $$;
drop trigger if exists staff_requests_site_log on public.staff_requests;
create trigger staff_requests_site_log after insert or update of status on public.staff_requests for each row execute function public._log_gate_alert();

-- ---------------------------------------------------------------- the board
create or replace function public.console_show(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; d public.event_days; w tstzrange; mode text; lw tstzrange; cw tstzrange;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if s.role = 'finance' then return public._err('permission_denied'); end if;
  -- the day the board reads (as the live board, 018): the one open now; after the edition its busiest; before it, the first
  select x.* into d from public.event_days x where x.event_id = e.id and now() <@ public._day_window(x) order by x.day_no limit 1;
  if d.event_id is not null then mode := 'live';
  elsif public._lifecycle(e) in ('closed', 'settled') then
    select x.* into d from public.event_days x where x.event_id = e.id
      order by (select count(*) from public.tickets k where k.event_id = e.id and k.checked_in_at <@ public._day_window(x)) desc, x.day_no desc limit 1;
    mode := 'past';
  else
    select x.* into d from public.event_days x where x.event_id = e.id order by x.day_no limit 1;
    mode := 'before';
  end if;
  w := case when d.event_id is not null then public._day_window(d) end;
  -- the log of that day, from its morning (the build-up of the day counts) to closing; before the edition, the latest lines
  lw := case when mode = 'before' or w is null then tstzrange(now() - interval '7 days', null) else tstzrange(lower(w) - interval '8 hours', upper(w) + interval '2 hours') end;
  -- counts and weather: that day's (from its morning); before the edition, the latest
  cw := case when mode = 'before' or w is null then null else tstzrange(lower(w) - interval '8 hours', upper(w)) end;
  return jsonb_build_object('ok', true, 'mode', mode, 'day', d.day_no, 'day_date', d.day, 'opens', to_char(d.opens, 'HH24:MI'), 'closes', to_char(d.closes, 'HH24:MI'),
    'can', jsonb_build_object('write', public._show_writes(s, e.id) and mode <> 'past', 'run', public._show_runs(s, e.id) and mode <> 'past',
      'incident', (public._runs_event(s, e.id) or s.role = 'ops' or public._is_brand_admin(s, e.brand_id)) and mode <> 'past'),
    'log', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'category', l.category, 'severity', l.severity, 'body', l.body, 'by', l.by_name, 'source', l.source,
        'area_name', (select name from public.event_areas a where a.event_id = e.id and a.key = l.area_key), 'gate', (select name from public.event_gates g where g.event_id = e.id and g.key = l.gate_key),
        'incident', l.incident_id) order by l.at desc, l.id desc), '[]'::jsonb)
      from (select * from public.site_log l0 where l0.event_id = e.id and l0.at <@ lw order by l0.at desc limit 300) l),
    'incidents', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'severity', i.severity, 'title', i.title, 'state', i.state, 'at', i.created_at,
        'assignee', split_part((select name from public.staff where id = i.assignee), ' ·', 1), 'gate', (select name from public.event_gates g where g.event_id = e.id and g.key = i.gate_key))
        order by i.state = 'resolved', i.created_at desc), '[]'::jsonb)
      from public.incidents i where i.event_id = e.id and (i.state <> 'resolved' or i.created_at <@ lw)),
    'alerts_open', (select count(*) from public.staff_requests q where q.event_id = e.id and q.kind = 'alert' and q.status = 'open'),
    -- people per area: the last count reported, and the entries scanned today at the area's gates
    'areas', (select coalesce(jsonb_agg(jsonb_build_object('key', a.key, 'name', a.name, 'capacity', a.capacity,
        'count', c.count, 'count_at', c.at, 'count_by', c.by_name,
        'entered', case when w is null then 0 else (select count(*) from public.tickets k join public.event_gates g on g.event_id = k.event_id and g.key = k.entry_gate
          where k.event_id = e.id and g.area_key = a.key and k.checked_in_at <@ w) end) order by a.sort), '[]'::jsonb)
      from public.event_areas a left join lateral (select c0.count, c0.at, c0.by_name from public.area_counts c0 where c0.event_id = e.id and c0.area_key = a.key
        and (cw is null or c0.at <@ cw) order by c0.at desc, c0.id desc limit 1) c on true where a.event_id = e.id),
    'weather', (select jsonb_build_object('wind', r.wind, 'gust', r.gust, 'rain', r.rain, 'lightning', r.lightning, 'temp', r.temp, 'note', r.note, 'at', r.at, 'by', r.by_name)
      from public.weather_readings r where r.event_id = e.id and (cw is null or r.at <@ cw) order by r.at desc, r.id desc limit 1),
    'readings', (select coalesce(jsonb_agg(jsonb_build_object('at', r.at, 'wind', r.wind, 'gust', r.gust) order by r.at, r.id), '[]'::jsonb)
      from (select * from public.weather_readings r0 where r0.event_id = e.id and (cw is null or r0.at <@ cw) order by r0.at desc, r0.id desc limit 24) r),
    'limits', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'metric', l.metric, 'threshold', l.threshold, 'level', l.level, 'action', l.action) order by l.metric, l.threshold), '[]'::jsonb)
      from public.weather_limits l where l.event_id = e.id),
    -- the gates in totals: entries today, in the last 5 minutes, posts filled
    'gates', jsonb_build_object(
      'entered', case when w is null then 0 else (select count(*) from public.tickets k where k.event_id = e.id and k.checked_in_at <@ w) end,
      'last5', (select count(*) from public.tickets k where k.event_id = e.id and k.checked_in_at > now() - interval '5 minutes'),
      'need', (select coalesce(sum(sh.need), 0) from public.gate_shifts sh where sh.event_id = e.id and sh.day_no = d.day_no),
      'posted', (select count(*) from public.gate_shifts sh join public.shift_posts p on p.shift_id = sh.id where sh.event_id = e.id and sh.day_no = d.day_no),
      'in', (select count(*) from public.gate_shifts sh join public.shift_posts p on p.shift_id = sh.id where sh.event_id = e.id and sh.day_no = d.day_no and p.checked_in_at is not null)),
    'gate_list', (select coalesce(jsonb_agg(jsonb_build_object('key', g.key, 'name', g.name) order by g.sort), '[]'::jsonb) from public.event_gates g where g.event_id = e.id));
end $$;

-- ---------------------------------------------------------------- rights
revoke execute on function public._show_writes(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._show_runs(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._slog(uuid, text, text, text, text, text, uuid, text) from public, anon, authenticated;
revoke execute on function public._show_tell(uuid, text, text, uuid) from public, anon, authenticated;
revoke execute on function public._wx_label(text) from public, anon, authenticated;
revoke execute on function public._wx_unit(text) from public, anon, authenticated;
revoke execute on function public._log_incident() from public, anon, authenticated;
revoke execute on function public._site_log_guard() from public, anon, authenticated;
revoke execute on function public._log_gate_alert() from public, anon, authenticated;
grant execute on function public.show_log_add(text, text, jsonb) to anon, authenticated;
grant execute on function public.show_log_incident(text, text, bigint, text) to anon, authenticated;
grant execute on function public.show_count(text, text, text, int) to anon, authenticated;
grant execute on function public.show_weather(text, text, jsonb) to anon, authenticated;
grant execute on function public.show_limit_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.console_show(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- the demo (service role only): the limits Beach, Please! 2027 works to, and the control room's
-- record of the busiest day of Beach, Please! 2026 (its log, counts and weather), so the board shows a show day
create or replace function public._uan_show_seed()
returns jsonb language plpgsql security definer set search_path = public as $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027'); old uuid := (select id from public.events where slug = 'beach-please-2026');
  d public.event_days; t0 timestamptz; ev uuid; r record; n int := 0;
begin
  if bp is null then return jsonb_build_object('ok', false, 'error', 'no_event'); end if;
  -- after a reset the limits stay and the log goes: each part is seeded when it is missing
  if exists (select 1 from public.weather_limits where event_id = bp) and (old is null or exists (select 1 from public.site_log where event_id = old)) then
    return jsonb_build_object('ok', true, 'seeded', false);
  end if;
  -- the limits, from the stage supplier's specifications and the safety plan
  foreach ev in array array[bp, old] loop
    if ev is null or exists (select 1 from public.weather_limits where event_id = ev) then continue; end if;
    insert into public.weather_limits(event_id, metric, threshold, level, action, sort) values
      (ev, 'wind', 12, 'warn', 'Strângem bannerele și steagurile; echipele de scenă verifică ancorele.', 1),
      (ev, 'gust', 17, 'warn', 'Liftul LED de pe Main Stage coboară; MC-ul anunță să nu urce nimeni pe structuri.', 2),
      (ev, 'gust', 20, 'stop', 'Oprim show-ul pe Main Stage și Stage B, golim zona din fața scenei; decizia o anunță managerul de zi.', 3),
      (ev, 'lightning', 10, 'warn', 'Pregătim adăposturile; anunț pe ecrane.', 4),
      (ev, 'lightning', 5, 'stop', 'Oprim toate scenele, publicul merge spre adăposturi și ieșiri, porțile nu mai primesc oameni.', 5),
      (ev, 'temp', 34, 'warn', 'Puncte de apă gratuită deschise la toate porțile; echipele medicale în alertă pentru deshidratare.', 6);
  end loop;
  if old is null or exists (select 1 from public.site_log where event_id = old) then return jsonb_build_object('ok', true, 'limits', 6); end if;
  -- the busiest day of 2026, as the control room recorded it
  select x.* into d from public.event_days x where x.event_id = old
    order by (select count(*) from public.tickets k where k.event_id = old and k.checked_in_at <@ public._day_window(x)) desc, x.day_no desc limit 1;
  if d.event_id is null then return jsonb_build_object('ok', true, 'limits', 6); end if;
  t0 := (d.day + time '12:00') at time zone 'Europe/Bucharest';
  for r in select * from (values
      (0, 'ops', 'info', null, null, 'Ședința de dimineață: toate echipele confirmate, 186 de oameni pe posturi la porți.', 'Radu Ionescu'),
      (150, 'ops', 'info', null, 'n1', 'Porțile Nord deschise la timp. Coadă de aproximativ 300 de oameni.', 'Radu Ionescu'),
      (175, 'crowd', 'warn', null, 'n2', 'N2: scannerul 3 nu citește codurile; trecut pe scannerul de rezervă.', 'Elena Vasile'),
      (205, 'medical', 'info', 'festival', null, 'Deshidratare ușoară lângă Stage B; tratat la punctul medical, a plecat singur.', 'Irina Constantin'),
      (240, 'weather', 'info', null, null, 'Vânt 8 m/s, rafale 11 m/s. Fără măsuri.', 'Radu Ionescu'),
      (290, 'lost', 'warn', 'festival', null, 'Copil de 9 ani despărțit de părinți la intrarea în zona de mâncare; dus la punctul de informații.', 'Ana Neagu'),
      (305, 'lost', 'info', 'festival', null, 'Copilul de la punctul de informații a fost luat de mama lui, după verificarea actelor.', 'Ana Neagu'),
      (330, 'crowd', 'warn', 'golden', null, 'Golden Circle se umple repede înainte de cap de afiș.', 'Irina Constantin'),
      (360, 'security', 'warn', null, 's2', 'S2: două brățări false oprite; predate jandarmeriei de la poartă.', 'Paul Georgescu'),
      (420, 'ops', 'info', 'festival', null, 'Barurile din zona Nord cer gheață; livrarea intră pe N1 în 20 de minute.', 'Cătălina Dumitru'),
      (480, 'medical', 'warn', 'golden', null, 'Leșin în Golden Circle; echipajul medical a ajuns în 3 minute, transportat la punctul medical.', 'Irina Constantin'),
      (540, 'ops', 'info', null, null, 'Cap de afiș pe Main Stage, la timp.', 'Victor Enache'),
      (620, 'crowd', 'info', null, 'n1', 'Ieșire masivă după concert; porțile Nord deschise complet pentru ieșire.', 'Radu Ionescu'),
      (700, 'ops', 'info', null, null, 'Ultimul set s-a terminat la 03:55. Zona festivalului golită la 04:40.', 'Radu Ionescu')) as x(m, cat, sev, ar, gt, body, who) loop
    insert into public.site_log(event_id, at, category, severity, area_key, gate_key, body, by_name) values (old, t0 + r.m * interval '1 minute', r.cat, r.sev, r.ar, r.gt, r.body, r.who);
    n := n + 1;
  end loop;
  insert into public.area_counts(event_id, area_key, count, at, by_name) values
    (old, 'golden', 5900, t0 + interval '320 minutes', 'Irina Constantin'), (old, 'golden', 7150, t0 + interval '335 minutes', 'Irina Constantin'),
    (old, 'golden', 7680, t0 + interval '350 minutes', 'Irina Constantin'), (old, 'golden', 7400, t0 + interval '600 minutes', 'Irina Constantin'),
    (old, 'vip', 3100, t0 + interval '400 minutes', 'Ana Neagu'), (old, 'camping', 7420, t0 + interval '120 minutes', 'Oana Florea');
  -- 7.680 of 8.000 is 96%: the count the board acted on
  insert into public.site_log(event_id, at, category, severity, area_key, body, by_name, source)
  values (old, t0 + interval '335 minutes', 'crowd', 'warn', 'golden', 'Golden Circle: 7150 de oameni, 89% din capacitate.', 'Irina Constantin', 'system'),
         (old, t0 + interval '350 minutes', 'crowd', 'critical', 'golden', 'Golden Circle: 7680 de oameni, 96% din capacitate. Intrările în zonă se opresc.', 'Irina Constantin', 'system'),
         (old, t0 + interval '600 minutes', 'crowd', 'info', 'golden', 'Golden Circle: 7400 de oameni, 93%. Intrările s-au redeschis după concert.', 'Irina Constantin', 'screen');
  insert into public.weather_readings(event_id, at, wind, gust, temp, by_name) select old, t0 + (g * 60) * interval '1 minute',
    (array[6, 7, 8, 8, 9, 10, 11, 9, 7, 6, 5, 5])[g + 1], (array[9, 10, 11, 12, 14, 16, 18, 13, 10, 9, 8, 7])[g + 1], (array[31, 32, 33, 33, 32, 30, 28, 27, 26, 25, 24, 24])[g + 1], 'Radu Ionescu'
  from generate_series(0, 11) g;
  insert into public.site_log(event_id, at, category, severity, body, by_name, source) values
    (old, t0 + interval '360 minutes', 'weather', 'warn', 'Rafale 18 m/s (limita 17): Liftul LED de pe Main Stage coboară; MC-ul anunță să nu urce nimeni pe structuri.', 'Radu Ionescu', 'system'),
    (old, t0 + interval '420 minutes', 'weather', 'info', 'Rafale 13 m/s: liftul LED urcă la loc.', 'Victor Enache', 'screen');
  return jsonb_build_object('ok', true, 'limits', 6, 'log', n + 5);
end $$;
revoke execute on function public._uan_show_seed() from public, anon, authenticated;
