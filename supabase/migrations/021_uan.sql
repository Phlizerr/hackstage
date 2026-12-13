-- 021 · UAN (12 Dec 2026): the organizer console becomes UAN, a workspace for running festivals.
-- UAN is for festival editions for now, so an event created in UAN is a festival unless the draft names another kind.
-- console_publish_event is redefined from 018 with that one change (kind); everything else is as in 018.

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
    kind = coalesce(nullif(left(p_draft->>'kind', 30), ''), 'Festival'),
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
-- Festivals only in UAN. With settings.uan_festivals_only = 'on' (set by deliver/demo-start.sql and `dev-server.mjs --demo`),
-- staff see and run only events of kind 'Festival'; the fan site is not affected (its functions don't ask who the staff are).
-- Off by default, so the test suites, which use the small events, keep their data.
create or replace function public._uan_shows(p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.settings where key = 'uan_festivals_only'), 'off') <> 'on'
    or exists (select 1 from public.events e where e.id = p_event and e.kind = 'Festival')
$$;

-- _sees_event and _runs_event as in 019, plus _uan_shows
create or replace function public._sees_event(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and not exists (select 1 from public.demo_drops dd where dd.event_id = p_event) and public._uan_shows(p_event) and (s.role in ('owner', 'finance')
    or exists (select 1 from public.event_staff es where es.event_id = p_event and es.staff_id = s.id and public._member_now(es.starts_on, es.ends_on)))
$$;

create or replace function public._runs_event(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and not exists (select 1 from public.demo_drops dd where dd.event_id = p_event) and public._uan_shows(p_event) and (s.role = 'owner'
    or (s.role = 'manager' and exists (select 1 from public.event_staff es where es.event_id = p_event and es.staff_id = s.id and public._member_now(es.starts_on, es.ends_on))))
$$;

revoke execute on function public._uan_shows(uuid) from public, anon, authenticated;
