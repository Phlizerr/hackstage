-- New Horizon · 016: access and show day (build spec phase 3, concept depth).
-- · CRD: credential types per event (days, areas, quota per company), request → approve (never your own) → issue; each
--   holder gets a link with a rotating QR on the ticket engine; revoking stops it; deactivating a person revokes theirs.
-- · SHF: shifts per gate and day with the headcount they need, posts, an overlap warning, check-in at the post.
-- · LIVE: what the live board reads (gates, shifts, areas, alerts), and an alert from a gate that goes to whoever covers that
--   gate now (the lead of the team holding it), with acknowledgement and escalation from 015. The scanner's own
--   "Cheamă coordonatorul" uses the same routing once the scanner has checked in to a post.
-- · INC: incidents with type, severity, gate, an owner, states (open, assigned, escalated, resolved) and a timeline.
-- The admission rules (ADM) run in the browser (web/admission.js), the same online and offline.
-- Safe to re-run, in order after 015.

-- ================================================================ CRD: credentials
create table if not exists public.credential_types (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  key text not null,
  name text not null,
  color text not null default '#111214',
  days int[],                     -- null: every day
  areas text[] not null default '{}',
  protected boolean not null default false,   -- gives access to restricted areas
  quota int,                      -- per company; null: no quota
  sort int not null default 0,
  unique (event_id, key)
);
create table if not exists public.credentials (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  type_id uuid not null references public.credential_types(id) on delete cascade,
  holder_name text not null,
  company text,
  staff_id uuid references public.staff(id) on delete set null,
  status text not null default 'requested' check (status in ('requested', 'issued', 'declined', 'revoked')),
  version int not null default 1,
  seed text,
  token text unique,
  note text,
  requested_by uuid references public.staff(id) on delete set null,
  requested_by_name text,
  decided_by text,
  decided_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists credentials_event_idx on public.credentials(event_id, status);
alter table public.credential_types enable row level security;
alter table public.credentials enable row level security;

insert into public.credential_types(event_id, key, name, color, days, areas, protected, quota, sort)
select e.id, x.k, x.n, x.c, x.d::int[], x.a::text[], x.p, x.q, x.s from public.events e, (values
  ('crew', 'Crew producție', '#FFB020', null, '{backstage,productie,festival}', true, 12, 0),
  ('artist', 'Artist', '#B79CFF', null, '{backstage,festival,vip}', true, null, 1),
  ('guest', 'Invitat artist', '#D9C8FF', null, '{festival,vip}', false, 4, 2),
  ('press', 'Presă', '#5AC8FA', '{1,2}', '{festival,backstage}', true, 2, 3),
  ('volunteer', 'Voluntar', '#34C759', null, '{festival,camping}', false, null, 4),
  ('security', 'Securitate', '#111214', null, '{festival,backstage,productie,golden,vip}', true, 40, 5),
  ('medical', 'Medical', '#FF3B30', null, '{festival,golden,vip,ultra,camping,backstage,productie}', true, null, 6),
  ('vipguest', 'Invitat VIP', '#B6FF3B', '{3}', '{festival,vip}', false, 10, 7)) as x(k, n, c, d, a, p, q, s)
where e.slug = 'beach-please-2027' on conflict do nothing;

do $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027'); bia uuid := (select id from public.staff where pin = '202605');
  man uuid := (select id from public.staff where pin = '202601'); i int;
begin
  if bp is null or exists (select 1 from public.credentials where event_id = bp) then return; end if;
  for i in 1..9 loop
    insert into public.credentials(event_id, type_id, holder_name, company, status, seed, token, requested_by, requested_by_name, decided_by, decided_at)
    select bp, t.id, (array['Andrei Toma','Cosmin Ilie','Diana Pop','Florin Matei','Gabi Stan','Horia Neagu','Irina Dobre','Lucian Vasile','Mara Ene'])[i], 'Stage Vendor SRL', 'issued',
      encode(extensions.gen_random_bytes(16), 'hex'), encode(extensions.gen_random_bytes(12), 'hex'), man, 'Andreea · Manager eveniment', 'Bianca · Admin Beach, Please!', now() - interval '2 days'
    from public.credential_types t where t.event_id = bp and t.key = 'crew';
  end loop;
  insert into public.credentials(event_id, type_id, holder_name, company, status, requested_by, requested_by_name, note)
  select bp, t.id, x, 'Stage Vendor SRL', 'requested', man, 'Andreea · Manager eveniment', 'echipa de montaj, ziua 0'
  from public.credential_types t, unnest(array['Nicu Radu', 'Oana Mitrea']) x where t.event_id = bp and t.key = 'crew';
  insert into public.credentials(event_id, type_id, holder_name, company, status, seed, token, requested_by, requested_by_name, decided_by, decided_at)
  select bp, t.id, x.n, x.c, 'issued', encode(extensions.gen_random_bytes(16), 'hex'), encode(extensions.gen_random_bytes(12), 'hex'), man, 'Andreea · Manager eveniment', 'Bianca · Admin Beach, Please!', now() - interval '1 day'
  from public.credential_types t, (values ('press', 'Ana Marin', 'Radio Costinești'), ('medical', 'Dr. Paul Iancu', 'ShowSafe Medical'), ('medical', 'Ioana Stoica', 'ShowSafe Medical')) as x(k, n, c)
  where t.event_id = bp and t.key = x.k;
end $$;

-- deactivating a person revokes their credentials everywhere (PPL-4, CRD-7)
create or replace function public._revoke_on_deactivate()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.active and not new.active then
    update public.credentials set status = 'revoked', revoked_at = now(), version = version + 1 where staff_id = new.id and status in ('issued', 'requested');
  end if;
  return new;
end $$;
drop trigger if exists staff_revoke_credentials on public.staff;
create trigger staff_revoke_credentials after update of active on public.staff for each row execute function public._revoke_on_deactivate();

create or replace function public._cred_json(c public.credentials, p_link boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'holder', c.holder_name, 'company', c.company, 'status', c.status, 'type', t.key, 'type_name', t.name, 'color', t.color,
    'note', c.note, 'requested_by', split_part(c.requested_by_name, ' ·', 1), 'requested_by_id', c.requested_by, 'decided_by', split_part(c.decided_by, ' ·', 1),
    'decided_at', c.decided_at, 'created_at', c.created_at, 'token', case when p_link and c.status = 'issued' then c.token end)
  from public.credential_types t where t.id = c.type_id
$$;

create or replace function public.console_credentials(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; appr boolean; req boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  appr := public._is_brand_admin(s, e.brand_id);
  req := appr or public._runs_event(s, e.id) or s.role = 'ops';
  if not req then return public._err('permission_denied'); end if;
  return jsonb_build_object('ok', true, 'can_request', req, 'can_approve', appr, 'me', s.id,
    'approver', (select split_part(name, ' ·', 1) from public.staff where id = public._brand_approver(e.brand_id)),
    'areas', (select coalesce(jsonb_object_agg(a.key, a.name), '{}'::jsonb) from public.event_areas a where a.event_id = e.id),
    'types', (select coalesce(jsonb_agg(jsonb_build_object('key', t.key, 'name', t.name, 'color', t.color, 'days', t.days, 'areas', t.areas, 'protected', t.protected, 'quota', t.quota,
        'issued', (select count(*) from public.credentials c where c.type_id = t.id and c.status = 'issued'),
        'requested', (select count(*) from public.credentials c where c.type_id = t.id and c.status = 'requested'),
        'companies', (select coalesce(jsonb_agg(jsonb_build_object('company', q.company, 'used', q.n)), '[]'::jsonb)
          from (select coalesce(c.company, '—') as company, count(*) as n from public.credentials c where c.type_id = t.id and c.status in ('issued', 'requested') group by 1) q))
        order by t.sort), '[]'::jsonb) from public.credential_types t where t.event_id = e.id),
    'items', (select coalesce(jsonb_agg(public._cred_json(c, appr or c.requested_by = s.id) order by c.status = 'requested' desc, c.created_at desc), '[]'::jsonb)
      from public.credentials c where c.event_id = e.id));
end $$;

-- a lead asks for credentials for a list of people of one company (CRD-5), within the company's quota (CRD-6)
create or replace function public.console_cred_request(p_session text, p_slug text, p_type text, p_company text, p_names jsonb, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; t public.credential_types; co text := nullif(left(trim(coalesce(p_company, '')), 80), ''); n int; used int; x text; k int := 0; apr uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not (public._runs_event(s, e.id) or s.role = 'ops' or public._is_brand_admin(s, e.brand_id)) then
    perform public._audit_ev(s.name, s.role, 'Încercare cerere acreditări', e.name, 'denied', e.id, 'ecran');
    return public._err('permission_denied');
  end if;
  select * into t from public.credential_types where event_id = e.id and key = p_type;
  if t.id is null or jsonb_typeof(p_names) <> 'array' then return public._err('bad_request'); end if;
  n := (select count(*) from jsonb_array_elements_text(p_names) v where length(trim(v)) >= 3);
  if n = 0 or n > 50 then return public._err('bad_request'); end if;
  if t.quota is not null then
    select count(*) into used from public.credentials c where c.type_id = t.id and coalesce(c.company, '—') = coalesce(co, '—') and c.status in ('issued', 'requested');
    if used + n > t.quota then return public._err('quota', jsonb_build_object('quota', t.quota, 'left', greatest(0, t.quota - used))); end if;
  end if;
  for x in select trim(v) from jsonb_array_elements_text(p_names) v where length(trim(v)) >= 3 loop
    insert into public.credentials(event_id, type_id, holder_name, company, requested_by, requested_by_name, note)
    values (e.id, t.id, left(x, 80), co, s.id, s.name, nullif(left(trim(coalesce(p_note, '')), 200), ''));
    k := k + 1;
  end loop;
  apr := public._brand_approver(e.brand_id, s.id);
  perform public._notify(apr, 'approval', 'Acreditări de aprobat: ' || k || ' × ' || t.name, e.name || coalesce(' · ' || co, '') || ' · cerute de ' || split_part(s.name, ' ·', 1),
    '#/console/e/' || e.slug || '/acreditari', e.id);
  perform public._audit_ev(s.name, s.role, 'Cerere acreditări', e.name || ': ' || k || ' × ' || t.name || coalesce(' · ' || co, ''), 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true, 'requested', k, 'approver', split_part((select name from public.staff where id = apr), ' ·', 1));
end $$;

-- the accreditation office approves or declines; nobody decides their own request (APR-6)
create or replace function public.console_cred_decide(p_session text, p_ids uuid[], p_approve boolean, p_note text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; c public.credentials; e public.events; n int := 0; own int := 0; who uuid; ev uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  for c in select * from public.credentials where id = any (p_ids) and status = 'requested' for update loop
    select * into e from public.events where id = c.event_id;
    if not public._is_brand_admin(s, e.brand_id) then
      perform public._audit_ev(s.name, s.role, 'Încercare aprobare acreditări', e.name, 'denied', e.id, 'ecran');
      return public._err('permission_denied');
    end if;
    if c.requested_by = s.id then own := own + 1; continue; end if;
    if coalesce(p_approve, false) then
      update public.credentials set status = 'issued', seed = encode(extensions.gen_random_bytes(16), 'hex'), token = encode(extensions.gen_random_bytes(12), 'hex'),
        decided_by = s.name, decided_at = now() where id = c.id;
    else
      update public.credentials set status = 'declined', decided_by = s.name, decided_at = now(), note = coalesce(nullif(left(trim(coalesce(p_note, '')), 200), ''), note) where id = c.id;
    end if;
    n := n + 1; who := c.requested_by; ev := e.id;
  end loop;
  if n > 0 then
    perform public._notify(who, 'credential', case when p_approve then 'Acreditări emise: ' || n else 'Acreditări refuzate: ' || n end,
      (select name from public.events where id = ev) || ' · de ' || split_part(s.name, ' ·', 1), '#/console', ev);
    perform public._audit_ev(s.name, s.role, case when p_approve then 'Acreditări aprobate și emise' else 'Acreditări refuzate' end,
      (select name from public.events where id = ev) || ': ' || n, 'allowed', ev, 'ecran');
  end if;
  return jsonb_build_object('ok', true, 'decided', n, 'own_skipped', own);
end $$;

create or replace function public.console_cred_revoke(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; c public.credentials; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into c from public.credentials where id = p_id;
  if c.id is null then return public._err('bad_request'); end if;
  select * into e from public.events where id = c.event_id;
  if not (public._is_brand_admin(s, e.brand_id) or public._runs_event(s, e.id)) then return public._err('permission_denied'); end if;
  update public.credentials set status = 'revoked', revoked_at = now(), version = version + 1 where id = c.id;
  perform public._audit_ev(s.name, s.role, 'Acreditare retrasă', e.name || ': ' || c.holder_name || coalesce(' · ' || c.company, ''), 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

-- the holder's own page (the link is the credential, like the fan's wallet): the rotating QR needs the seed
create or replace function public.credential_view(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.credentials; t public.credential_types; e public.events;
begin
  select * into c from public.credentials where token = p_token and length(coalesce(p_token, '')) >= 16;
  if c.id is null then return public._err('not_found'); end if;
  select * into t from public.credential_types where id = c.type_id;
  select * into e from public.events where id = c.event_id;
  return jsonb_build_object('ok', true, 'server_now', now(), 'id', c.id, 'version', c.version, 'seed', case when c.status = 'issued' then c.seed end,
    'status', c.status, 'holder', c.holder_name, 'company', c.company, 'type', t.name, 'color', t.color, 'event', e.name, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
    'days', (select coalesce(jsonb_agg(to_char(d.day, 'DD.MM') order by d.day_no), '[]'::jsonb) from public.event_days d where d.event_id = e.id and (t.days is null or d.day_no = any (t.days))),
    'areas', (select coalesce(jsonb_agg(a.name order by a.sort), '[]'::jsonb) from public.event_areas a where a.event_id = e.id and a.key = any (t.areas)));
end $$;

-- ================================================================ SHF: shifts and posts
create table if not exists public.gate_shifts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  gate_key text not null,
  day_no int not null,
  starts time not null,
  ends time not null,
  need int not null default 2,
  unique (event_id, gate_key, day_no, starts)
);
create table if not exists public.shift_posts (
  shift_id uuid not null references public.gate_shifts(id) on delete cascade,
  staff_id uuid not null references public.staff(id) on delete cascade,
  placed_by text,
  checked_in_at timestamptz,
  primary key (shift_id, staff_id)
);
alter table public.gate_shifts enable row level security;
alter table public.shift_posts enable row level security;

insert into public.gate_shifts(event_id, gate_key, day_no, starts, ends, need)
select e.id, g.key, d.day_no, x.st::time, x.en::time, case when g.group_key in ('nord', 'sud') then 3 else 2 end
from public.events e join public.event_gates g on g.event_id = e.id join public.event_days d on d.event_id = e.id, (values ('15:00', '21:30'), ('21:00', '04:00')) as x(st, en)
where e.slug = 'beach-please-2027' and g.key in ('n1', 'n2', 'n3', 'n4', 's1', 's2', 's3', 'gc', 'vip', 'staff') on conflict do nothing;
insert into public.gate_shifts(event_id, gate_key, day_no, starts, ends, need)
select e.id, g.key, d.day_no, '20:00', '02:00', 2 from public.events e join public.event_gates g on g.event_id = e.id join public.event_days d on d.event_id = e.id
where e.slug = 'sunset-session' on conflict do nothing;
do $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027');
begin
  if bp is null or exists (select 1 from public.shift_posts p join public.gate_shifts g on g.id = p.shift_id where g.event_id = bp) then return; end if;
  insert into public.shift_posts(shift_id, staff_id, placed_by)
  select g.id, st.id, 'Radu · Coordonator acces' from public.gate_shifts g, public.staff st
  where g.event_id = bp and g.day_no = 1 and ((st.name like 'Elena%' and g.gate_key = 'n1' and g.starts = '15:00') or (st.name like 'Elena%' and g.gate_key = 's2' and g.starts = '15:00')
     or (st.name like 'Paul%' and g.gate_key = 's1' and g.starts = '15:00') or (st.pin = '202603' and g.gate_key = 'n3' and g.starts = '21:00'))
  on conflict do nothing;
end $$;

-- a shift as absolute times (overnight shifts end the next day)
create or replace function public._shift_span(g public.gate_shifts)
returns tstzrange language sql stable security definer set search_path = public as $$
  select tstzrange((d.day + g.starts) at time zone 'Europe/Bucharest', (d.day + g.ends + case when g.ends <= g.starts then interval '1 day' else interval '0' end) at time zone 'Europe/Bucharest')
  from public.event_days d where d.event_id = g.event_id and d.day_no = g.day_no
$$;

-- the other shifts this person holds at the same time, on any event (SHF-2, PPL-7)
create or replace function public._shift_overlaps(p_staff uuid, p_shift uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('event', e.name, 'gate', coalesce(gt.name, o.gate_key), 'day', o.day_no, 'starts', to_char(o.starts, 'HH24:MI'), 'ends', to_char(o.ends, 'HH24:MI'))), '[]'::jsonb)
  from public.gate_shifts me, public.shift_posts p join public.gate_shifts o on o.id = p.shift_id join public.events e on e.id = o.event_id
  left join public.event_gates gt on gt.event_id = o.event_id and gt.key = o.gate_key
  where me.id = p_shift and p.staff_id = p_staff and o.id <> me.id and public._shift_span(o) && public._shift_span(me)
$$;

create or replace function public.console_shifts(p_session text, p_slug text, p_day int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; dn int; can boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  dn := coalesce(p_day, 1);
  can := public._runs_event(s, e.id) or (s.role = 'ops' and public._sees_event(s, e.id)) or public._is_brand_admin(s, e.brand_id);
  return jsonb_build_object('ok', true, 'can_place', can, 'day', dn, 'me', s.id,
    'days', (select coalesce(jsonb_agg(jsonb_build_object('no', d.day_no, 'day', d.day) order by d.day_no), '[]'::jsonb) from public.event_days d where d.event_id = e.id),
    'gates', (select coalesce(jsonb_agg(jsonb_build_object('key', g.key, 'name', g.name, 'group', g.group_name,
        'shifts', (select coalesce(jsonb_agg(jsonb_build_object('id', sh.id, 'starts', to_char(sh.starts, 'HH24:MI'), 'ends', to_char(sh.ends, 'HH24:MI'), 'need', sh.need,
            'posts', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'checked_in', p.checked_in_at, 'overlaps', public._shift_overlaps(st.id, sh.id)) order by st.name), '[]'::jsonb)
              from public.shift_posts p join public.staff st on st.id = p.staff_id where p.shift_id = sh.id)) order by sh.starts), '[]'::jsonb)
          from public.gate_shifts sh where sh.event_id = e.id and sh.gate_key = g.key and sh.day_no = dn)) order by g.sort), '[]'::jsonb)
      from public.event_gates g where g.event_id = e.id and exists (select 1 from public.gate_shifts sh where sh.event_id = e.id and sh.gate_key = g.key)),
    'pool', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role) order by st.role desc, st.name), '[]'::jsonb)
      from public.event_staff es join public.staff st on st.id = es.staff_id where es.event_id = e.id and st.active and st.role in ('gate', 'ops')));
end $$;

create or replace function public.console_shift_place(p_session text, p_shift uuid, p_staff uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; sh public.gate_shifts; e public.events; st public.staff; ov jsonb; gn text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into sh from public.gate_shifts where id = p_shift;
  if sh.id is null then return public._err('bad_request'); end if;
  select * into e from public.events where id = sh.event_id;
  if not (public._runs_event(s, e.id) or (s.role = 'ops' and public._sees_event(s, e.id)) or public._is_brand_admin(s, e.brand_id)) then
    perform public._audit_ev(s.name, s.role, 'Încercare modificare ture', e.name, 'denied', e.id, 'ecran');
    return public._err('permission_denied');
  end if;
  select * into st from public.staff where id = p_staff;
  if st.id is null or not exists (select 1 from public.event_staff es where es.event_id = e.id and es.staff_id = st.id) then return public._err('bad_request'); end if;
  select name into gn from public.event_gates where event_id = e.id and key = sh.gate_key;
  if coalesce(p_on, true) then
    insert into public.shift_posts(shift_id, staff_id, placed_by) values (sh.id, st.id, s.name) on conflict do nothing;
    ov := public._shift_overlaps(st.id, sh.id);
    perform public._notify(st.id, 'assignment', 'Tură nouă: ' || coalesce(gn, sh.gate_key) || ', ziua ' || sh.day_no, e.name || ' · ' || to_char(sh.starts, 'HH24:MI') || '–' || to_char(sh.ends, 'HH24:MI'),
      '#/console', e.id);
  else
    delete from public.shift_posts where shift_id = sh.id and staff_id = st.id;
    ov := '[]'::jsonb;
  end if;
  perform public._audit_ev(s.name, s.role, case when coalesce(p_on, true) then 'Pus pe tură' else 'Scos de pe tură' end,
    e.name || ': ' || split_part(st.name, ' ·', 1) || ' · ' || coalesce(gn, sh.gate_key) || ' · ziua ' || sh.day_no || ' ' || to_char(sh.starts, 'HH24:MI') || '–' || to_char(sh.ends, 'HH24:MI')
    || case when jsonb_array_length(ov) > 0 then ' · suprapunere cu ' || jsonb_array_length(ov) || ' altă tură' else '' end, 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true, 'overlaps', ov);
end $$;

-- check-in at the post: the person themselves, or whoever places people on shifts (GATE-1, SHF-4)
create or replace function public.console_shift_checkin(p_session text, p_shift uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; sh public.gate_shifts; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into sh from public.gate_shifts where id = p_shift;
  if sh.id is null then return public._err('bad_request'); end if;
  select * into e from public.events where id = sh.event_id;
  update public.shift_posts set checked_in_at = coalesce(checked_in_at, now()) where shift_id = sh.id and staff_id = s.id;
  if not found then return public._err('bad_request'); end if;
  perform public._audit_ev(s.name, s.role, 'Pontaj la post', e.name || ': ' || (select name from public.event_gates where event_id = e.id and key = sh.gate_key)
    || ' · ziua ' || sh.day_no, 'allowed', e.id, 'poartă');
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ LIVE: who covers a gate now; the board; alerts from the board
create or replace function public._gate_cover(p_event uuid, p_gate text, p_not uuid default null)
returns uuid language sql stable security definer set search_path = public as $$
  with recursive t0 as (select id, parent_id, 0 as up from public.teams where event_id = p_event and p_gate is not null and p_gate = any (gates)),
  up as (select * from t0 union all select t.id, t.parent_id, up.up + 1 from public.teams t join up on t.id = up.parent_id)
  select m.staff_id from up join public.team_members m on m.team_id = up.id join public.staff st on st.id = m.staff_id
  where m.lead and st.active and m.staff_id is distinct from p_not order by up.up limit 1
$$;

create or replace function public.console_live(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; dn int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  -- the show day today, or day 1 as the rehearsal before the event
  dn := coalesce((select d.day_no from public.event_days d where d.event_id = e.id and d.day = (now() at time zone 'Europe/Bucharest')::date), 1);
  return jsonb_build_object('ok', true, 'day', dn, 'live', exists (select 1 from public.event_days d where d.event_id = e.id and d.day = (now() at time zone 'Europe/Bucharest')::date),
    'can_alert', public._sees_event(s, e.id) and s.role <> 'finance', 'can_incident', public._runs_event(s, e.id) or s.role = 'ops' or public._is_brand_admin(s, e.brand_id),
    'checked_in', (select count(*) from public.tickets k where k.event_id = e.id and k.status = 'checked_in'),
    'sold', (select coalesce(sum(sold), 0) from public.ticket_types t where t.event_id = e.id and not t.addon),
    'areas', (select coalesce(jsonb_agg(jsonb_build_object('key', a.key, 'name', a.name, 'capacity', a.capacity) order by a.sort), '[]'::jsonb) from public.event_areas a where a.event_id = e.id),
    'gates', (select coalesce(jsonb_agg(jsonb_build_object('key', g.key, 'name', g.name, 'group', g.group_name, 'area', g.area_key, 'kind', g.kind,
        'cover', (select split_part(name, ' ·', 1) from public.staff where id = public._gate_cover(e.id, g.key)),
        'need', (select coalesce(sum(sh.need), 0) from public.gate_shifts sh where sh.event_id = e.id and sh.gate_key = g.key and sh.day_no = dn),
        'posts', (select coalesce(jsonb_agg(jsonb_build_object('name', split_part(st.name, ' ·', 1), 'in', p.checked_in_at is not null, 'shift', to_char(sh.starts, 'HH24:MI') || '–' || to_char(sh.ends, 'HH24:MI'))), '[]'::jsonb)
          from public.gate_shifts sh join public.shift_posts p on p.shift_id = sh.id join public.staff st on st.id = p.staff_id where sh.event_id = e.id and sh.gate_key = g.key and sh.day_no = dn))
        order by g.sort), '[]'::jsonb) from public.event_gates g where g.event_id = e.id),
    'alerts', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'title', q.title, 'note', q.note, 'to', split_part(ap.name, ' ·', 1), 'from', split_part(rq.name, ' ·', 1),
        'state', case when q.status <> 'open' then 'rezolvată' when q.acked_at is not null then 'preluată' else 'deschisă' end, 'escalated', q.escalated,
        'at', q.created_at, 'acked_at', q.acked_at, 'acked_by', split_part(q.acked_by, ' ·', 1), 'done_at', q.decided_at) order by q.created_at desc), '[]'::jsonb)
      from (select * from public.staff_requests where event_id = e.id and kind = 'alert' order by created_at desc limit 12) q
      left join public.staff ap on ap.id = q.approver left join public.staff rq on rq.id = q.requested_by));
end $$;

-- an alert from the board or a gate: to whoever covers that gate now (LIVE-2), critical, so it escalates without an answer
create or replace function public.console_live_alert(p_session text, p_slug text, p_gate text, p_kind text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; g public.event_gates; to_id uuid; rid uuid; ttl text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) or s.role = 'finance' then return public._err('permission_denied'); end if;
  select * into g from public.event_gates where event_id = e.id and key = p_gate;
  if g.key is null then return public._err('bad_request'); end if;
  to_id := coalesce(public._gate_cover(e.id, g.key, s.id),
    (select st.id from public.staff st join public.event_staff es on es.staff_id = st.id where es.event_id = e.id and st.role = 'ops' and st.id <> s.id and st.active order by es.created_at limit 1),
    (select st.id from public.staff st join public.event_staff es on es.staff_id = st.id where es.event_id = e.id and st.role = 'manager' and st.id <> s.id and st.active order by es.created_at limit 1),
    (select id from public.staff where role = 'owner' order by created_at limit 1));
  ttl := case p_kind when 'queue' then 'Coadă mare' when 'crowd' then 'Aglomerație' when 'offline' then 'Telefon offline' else 'Ajutor' end || ' · ' || g.name;
  insert into public.staff_requests(kind, event_id, requested_by, approver, title, note) values ('alert', e.id, s.id, to_id, ttl, nullif(left(trim(coalesce(p_note, '')), 300), '')) returning id into rid;
  perform public._audit_ev(s.name, s.role, 'Alertă de la poartă', e.name || ': ' || ttl || ' → ' || split_part((select name from public.staff where id = to_id), ' ·', 1), 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true, 'id', rid, 'to', split_part((select name from public.staff where id = to_id), ' ·', 1));
end $$;

-- ================================================================ INC: incidents
create table if not exists public.incidents (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  kind text not null check (kind in ('fake_ticket', 'crowd', 'refused', 'medical', 'security', 'other')),
  severity text not null default 'medium' check (severity in ('low', 'medium', 'high')),
  gate_key text,
  title text not null,
  notes text,
  state text not null default 'open' check (state in ('open', 'assigned', 'escalated', 'resolved')),
  assignee uuid references public.staff(id) on delete set null,
  alert_id uuid,
  created_by text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  timeline jsonb not null default '[]'::jsonb
);
alter table public.incidents enable row level security;

create or replace function public.console_incidents(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) or s.role = 'finance' then return public._err('permission_denied'); end if;
  return jsonb_build_object('ok', true, 'can_edit', public._runs_event(s, e.id) or s.role = 'ops' or public._is_brand_admin(s, e.brand_id),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role) order by st.role, st.name), '[]'::jsonb)
      from public.event_staff es join public.staff st on st.id = es.staff_id where es.event_id = e.id and st.active and st.role in ('manager', 'ops', 'gate')),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'severity', i.severity, 'gate', (select name from public.event_gates g where g.event_id = e.id and g.key = i.gate_key),
        'gate_key', i.gate_key, 'title', i.title, 'notes', i.notes, 'state', i.state, 'assignee', (select name from public.staff where id = i.assignee), 'assignee_id', i.assignee,
        'created_by', split_part(i.created_by, ' ·', 1), 'at', i.created_at, 'resolved_at', i.resolved_at, 'timeline', i.timeline) order by i.state = 'resolved', i.created_at desc), '[]'::jsonb)
      from public.incidents i where i.event_id = e.id));
end $$;

-- create, assign, escalate or resolve; every step goes into the incident's timeline; security and medical get told (INC-3)
create or replace function public.console_incident_save(p_session text, p_slug text, p_inc jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; i public.incidents; st text := nullif(p_inc->>'state', ''); asg uuid := nullif(p_inc->>'assignee', '')::uuid; step text; up uuid; lead uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not (public._runs_event(s, e.id) or s.role = 'ops' or public._is_brand_admin(s, e.brand_id)) then
    perform public._audit_ev(s.name, s.role, 'Încercare incident', e.name, 'denied', e.id, 'ecran');
    return public._err('permission_denied');
  end if;
  if nullif(p_inc->>'id', '') is null then
    if coalesce(p_inc->>'kind', '') not in ('fake_ticket', 'crowd', 'refused', 'medical', 'security', 'other') or length(trim(coalesce(p_inc->>'title', ''))) < 3 then return public._err('bad_request'); end if;
    insert into public.incidents(event_id, kind, severity, gate_key, title, notes, alert_id, created_by, timeline)
    values (e.id, p_inc->>'kind', coalesce(nullif(p_inc->>'severity', ''), 'medium'), nullif(p_inc->>'gate', ''), left(trim(p_inc->>'title'), 120), nullif(left(trim(coalesce(p_inc->>'notes', '')), 600), ''),
            nullif(p_inc->>'alert', '')::uuid, s.name, jsonb_build_array(jsonb_build_object('at', now(), 'by', split_part(s.name, ' ·', 1), 'what', 'Deschis')))
    returning * into i;
    if i.kind in ('medical', 'security') then
      lead := (select m.staff_id from public.teams t join public.team_members m on m.team_id = t.id where t.event_id = e.id and t.parent_id is null and m.lead and t.name ilike '%securitate%' limit 1);
      if lead is not null and lead <> s.id then
        perform public._notify(lead, 'alert', 'Incident ' || case i.kind when 'medical' then 'medical' else 'de securitate' end || ': ' || i.title, e.name, '#/console/e/' || e.slug || '/live', e.id, i.severity = 'high');
      end if;
    end if;
    perform public._audit_ev(s.name, s.role, 'Incident deschis', e.name || ': ' || i.title, 'allowed', e.id, 'ecran');
    return jsonb_build_object('ok', true, 'id', i.id);
  end if;
  select * into i from public.incidents where id = (p_inc->>'id')::uuid and event_id = e.id for update;
  if i.id is null then return public._err('bad_request'); end if;
  if st is not null and st not in ('assigned', 'escalated', 'resolved', 'open') then return public._err('bad_request'); end if;
  if asg is not null then
    if not exists (select 1 from public.event_staff es where es.event_id = e.id and es.staff_id = asg) then return public._err('bad_request'); end if;
    update public.incidents set assignee = asg, state = case when state = 'open' then 'assigned' else state end where id = i.id;
    step := 'Dat lui ' || split_part((select name from public.staff where id = asg), ' ·', 1);
    perform public._notify(asg, 'assignment', 'Incident dat ție: ' || i.title, e.name, '#/console/e/' || e.slug || '/live', e.id);
  end if;
  if st = 'escalated' then
    up := coalesce((select st2.id from public.staff st2 join public.event_staff es on es.staff_id = st2.id where es.event_id = e.id and st2.role = 'manager' and st2.id <> s.id order by es.created_at limit 1),
                   (select id from public.staff where role = 'owner' order by created_at limit 1));
    update public.incidents set state = 'escalated' where id = i.id;
    step := 'Escaladat la ' || split_part((select name from public.staff where id = up), ' ·', 1);
    perform public._notify(up, 'escalation', 'Incident escaladat: ' || i.title, e.name || ' · de ' || split_part(s.name, ' ·', 1), '#/console/e/' || e.slug || '/live', e.id, i.severity = 'high');
  elsif st = 'resolved' then
    update public.incidents set state = 'resolved', resolved_at = now() where id = i.id;
    step := 'Rezolvat' || coalesce(': ' || nullif(left(trim(coalesce(p_inc->>'notes', '')), 200), ''), '');
  elsif st = 'open' then
    update public.incidents set state = 'open', resolved_at = null where id = i.id;
    step := 'Redeschis';
  end if;
  if step is null then return public._err('bad_request'); end if;
  update public.incidents set timeline = timeline || jsonb_build_array(jsonb_build_object('at', now(), 'by', split_part(s.name, ' ·', 1), 'what', step)) where id = i.id;
  perform public._audit_ev(s.name, s.role, 'Incident', e.name || ': ' || i.title || ' · ' || step, 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- gate_alert: from 011, patched in 016
create or replace function public.gate_alert(p_session text, p_slug text, p_kind text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; to_id uuid; tn text; rid uuid; ttl text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role not in ('gate', 'ops') then return public._err('permission_denied'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if exists (select 1 from public.staff_requests where requested_by = s.id and kind = 'alert' and status = 'open'
             and created_at > now() - interval '1 minute') then
    return public._err('too_soon');
  end if;
  ttl := case p_kind when 'queue' then 'Coadă mare' when 'incident' then 'Incident' else 'Am nevoie de ajutor' end
         || ' · ' || coalesce(s.title, split_part(s.name, ' ·', 1));
  -- who covers this scanner's gate now (016): the lead of the team holding the gate of the post they checked in to
  to_id := public._gate_cover(e.id, (select g.gate_key from public.shift_posts p join public.gate_shifts g on g.id = p.shift_id
      where p.staff_id = s.id and g.event_id = e.id and p.checked_in_at is not null order by p.checked_in_at desc limit 1), s.id);
  if to_id is null then
    select st.id into to_id from public.staff st
      where st.id = s.reports_to and st.role in ('ops', 'manager', 'owner') and public._sees_event(st, e.id);
  end if;
  if to_id is null then
    select st.id into to_id from public.staff st join public.event_staff es on es.staff_id = st.id
      where es.event_id = e.id and st.role = 'ops' and st.id <> s.id order by es.created_at limit 1;
  end if;
  if to_id is null then
    select st.id into to_id from public.staff st join public.event_staff es on es.staff_id = st.id
      where es.event_id = e.id and st.role = 'manager' order by es.created_at limit 1;
  end if;
  if to_id is null then select id into to_id from public.staff where role = 'owner' order by created_at limit 1; end if;
  insert into public.staff_requests(kind, event_id, requested_by, approver, title, note)
    values ('alert', e.id, s.id, to_id, ttl, nullif(left(trim(coalesce(p_note, '')), 300), '')) returning id into rid;
  select name into tn from public.staff where id = to_id;
  perform public._audit(s.name, s.role, 'Alertă de la poartă', e.name || ': ' || ttl || ' → ' || split_part(tn, ' ·', 1), 'allowed');
  return jsonb_build_object('ok', true, 'id', rid, 'to', split_part(tn, ' ·', 1));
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
  public.console_step_comment(text, text, text, text),
  public.console_credentials(text, text),
  public.console_cred_request(text, text, text, text, jsonb, text),
  public.console_cred_decide(text, uuid[], boolean, text),
  public.console_cred_revoke(text, uuid),
  public.credential_view(text),
  public.console_shifts(text, text, int),
  public.console_shift_place(text, uuid, uuid, boolean),
  public.console_shift_checkin(text, uuid),
  public.console_live(text, text),
  public.console_live_alert(text, text, text, text, text),
  public.console_incidents(text, text),
  public.console_incident_save(text, text, jsonb)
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
