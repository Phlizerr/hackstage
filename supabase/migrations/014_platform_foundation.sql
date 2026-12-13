-- New Horizon · 014: platform foundation (build spec of 29 Nov 2026, phase 1, concept depth).
-- · ORG: a group (NIBIRU Group) with brands (NIBIRU, Beach, Please!); every event belongs to one brand; brand admins with a
--   deputy for a period; brand rules that may only be stricter than the group's (`_org_rules(event)`); new brands from a form.
-- · IAM: sign-in lockout per network (10 wrong PINs in 15 minutes), every failed sign-in in the audit log, sessions that
--   expire (8 h owner and finance, 12 h the rest), sign-out that ends the session on the server, admins ending sessions.
-- · PPL: person profiles (phone, email, type, company, languages, licences, emergency contact), membership dates on each
--   event (access starts and stops by itself), edits with history, deactivation that ends memberships and sessions at
--   once, bulk import with a preview.
-- · PRM: a catalogue of single actions, role templates, grants with a scope (group, brand, event, gate group, area), and
--   the "who can?" / "what can?" questions. The 010–013 role checks still decide; the grants show the target model.
-- · AUD: the audit log is append-only (only the demo reset may empty it), rows carry the event and the route, and the
--   console searches, filters and exports it within each person's scope.
-- Demo: Bianca, admin of Beach, Please! (PIN 202605). Safe to re-run, in order after 013. No data table is dropped.

-- columns used by functions below (people can be deactivated: IAM, PPL)
alter table public.staff add column if not exists active boolean not null default true;
alter table public.staff add column if not exists deactivated_at timestamptz;
alter table public.staff add column if not exists deactivated_by text;

-- ================================================================ ORG: group and brands
create table if not exists public.brands (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  parent_id uuid references public.brands(id) on delete cascade,     -- null: the group
  rules jsonb not null default '{}'::jsonb,                          -- only stricter than the group: resale_cap_max, max_per_person_max, principles
  defaults jsonb not null default '{}'::jsonb,                       -- for new events: sale mode, resale cap, fees
  created_by text,
  created_at timestamptz not null default now()
);
alter table public.brands enable row level security;
insert into public.brands(slug, name, created_by) values ('grup', 'NIBIRU Group', 'sistem') on conflict (slug) do nothing;
insert into public.brands(slug, name, parent_id, rules, defaults, created_by)
select 'nibiru', 'NIBIRU', g.id, '{}'::jsonb, '{"onsale":"direct","resale_cap_pct":100,"fees":"5% organizator + 3% platformă"}'::jsonb, 'sistem'
from public.brands g where g.slug = 'grup' on conflict (slug) do nothing;
insert into public.brands(slug, name, parent_id, rules, defaults, created_by)
select 'beach-please', 'Beach, Please!', g.id, '{"resale_cap_max":120,"max_per_person_max":4,"principles":["Corectitudine pentru fani înainte de venit"]}'::jsonb,
       '{"onsale":"registration","resale_cap_pct":120,"fees":"5% organizator + 3% platformă"}'::jsonb, 'sistem'
from public.brands g where g.slug = 'grup' on conflict (slug) do nothing;

alter table public.events add column if not exists brand_id uuid references public.brands(id);
alter table public.events add column if not exists draft boolean not null default false;   -- private until announced (EVT-2, 015)
update public.events set brand_id = (select id from public.brands where slug = 'beach-please') where brand_id is null and slug like 'beach-please%';
update public.events set brand_id = (select id from public.brands where slug = 'nibiru') where brand_id is null;
create or replace function public._event_brand_default()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.brand_id is null then new.brand_id := (select id from public.brands where slug = 'nibiru'); end if;
  return new;
end $$;
drop trigger if exists events_brand_default on public.events;
create trigger events_brand_default before insert on public.events for each row execute function public._event_brand_default();

create table if not exists public.brand_admins (
  brand_id uuid not null references public.brands(id) on delete cascade,
  staff_id uuid not null references public.staff(id) on delete cascade,
  deputy_id uuid references public.staff(id) on delete set null,
  deputy_until timestamptz,
  created_at timestamptz not null default now(),
  primary key (brand_id, staff_id)
);
alter table public.brand_admins enable row level security;

-- the demo admin of Beach, Please! (her PIN is a demo PIN, like the others in the demo guide)
insert into public.staff(name, role, pin, invited_by, title, reports_to)
select 'Bianca · Admin Beach, Please!', 'manager', '202605', 'sistem', 'Admin Beach, Please! · acreditare', (select id from public.staff where role = 'owner' order by created_at limit 1)
where not exists (select 1 from public.staff where pin = '202605');
insert into public.event_staff(event_id, staff_id, added_by)
select e.id, st.id, 'sistem' from public.events e, public.staff st where st.pin = '202605' and e.slug = 'beach-please-2027' on conflict do nothing;
insert into public.brand_admins(brand_id, staff_id, deputy_id)
select b.id, st.id, (select id from public.staff where pin = '202601') from public.brands b, public.staff st
where b.slug = 'beach-please' and st.pin = '202605' on conflict do nothing;
insert into public.brand_admins(brand_id, staff_id)
select b.id, st.id from public.brands b, (select id from public.staff where role = 'owner' order by created_at limit 1) st
where b.slug in ('grup', 'nibiru') on conflict do nothing;

create or replace function public._group_id()
returns uuid language sql stable security definer set search_path = public as $$ select id from public.brands where parent_id is null order by created_at limit 1 $$;

-- group admins (the owner, and anyone named on the group) manage every brand; brand admins only theirs
create or replace function public._is_brand_admin(s public.staff, p_brand uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and (s.role = 'owner' or exists (select 1 from public.brand_admins a where a.staff_id = s.id and (a.brand_id = p_brand or a.brand_id = public._group_id())))
$$;

-- who decides for a brand right now: its admin, or the deputy while the deputy period runs, else the owner
create or replace function public._brand_approver(p_brand uuid, p_not uuid default null)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    (select case when a.deputy_id is not null and a.deputy_until > now() then a.deputy_id else a.staff_id end
       from public.brand_admins a join public.staff st on st.id = a.staff_id
      where a.brand_id = p_brand and st.role <> 'owner' and st.active and a.staff_id is distinct from p_not order by a.created_at limit 1),
    (select id from public.staff where role = 'owner' order by created_at limit 1))
$$;

-- a brand's rules = the group's, tightened by the brand's own (never loosened)
create or replace function public._brand_rules(p_brand uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select x.g || jsonb_build_object(
      'resale_cap_max', least((x.g->>'resale_cap_max')::int, coalesce((b.rules->>'resale_cap_max')::int, 999)),
      'max_per_person_max', least((x.g->>'max_per_person_max')::int, coalesce((b.rules->>'max_per_person_max')::int, 999)),
      'principles', coalesce(x.g->'principles', '[]'::jsonb) || coalesce(b.rules->'principles', '[]'::jsonb),
      'group_resale_cap_max', (x.g->>'resale_cap_max')::int, 'group_max_per_person_max', (x.g->>'max_per_person_max')::int,
      'brand', b.name, 'brand_slug', b.slug)
  from (select public._org_rules() as g) x left join public.brands b on b.id = p_brand and b.parent_id is not null
$$;
create or replace function public._org_rules(p_event uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select public._brand_rules((select brand_id from public.events where id = p_event))
$$;

-- ================================================================ AUD: append-only, with event and route
alter table public.audit_log add column if not exists event_id uuid;
alter table public.audit_log add column if not exists route text;
create index if not exists audit_log_event_idx on public.audit_log(event_id, at desc);
create or replace function public._audit_guard()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('nh.audit_wipe', true), '') <> 'on' then
    raise exception 'audit_log is append-only';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists audit_log_append_only on public.audit_log;
create trigger audit_log_append_only before update or delete on public.audit_log for each row execute function public._audit_guard();

create or replace function public._audit_ev(p_actor text, p_role text, p_action text, p_detail text, p_outcome text, p_event uuid, p_route text default 'ecran')
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log(actor, role, action, detail, outcome, event_id, route) values (p_actor, p_role, p_action, p_detail, p_outcome, p_event, p_route)
$$;

-- ================================================================ IAM: lockout, failed sign-ins, expiring sessions, sign-out
alter table public.staff_sessions add column if not exists expires_at timestamptz;
update public.staff_sessions set expires_at = now() + interval '12 hours' where expires_at is null;

create table if not exists public.staff_login_failures (net text not null, at timestamptz not null default now());
create index if not exists staff_login_failures_idx on public.staff_login_failures(net, at);
alter table public.staff_login_failures enable row level security;

-- the caller's network, as an anonymous code (salted hash; the address itself is never stored)
create or replace function public._staff_net()
returns text language plpgsql stable security definer set search_path = public as $$
declare h text; ip text;
begin
  begin h := nullif(current_setting('request.headers', true), ''); exception when others then h := null; end;
  ip := split_part(coalesce((h::json)->>'x-forwarded-for', (h::json)->>'x-real-ip', 'local'), ',', 1);
  return md5(coalesce((select value from public.settings where key = 'ip_salt'), '') || trim(ip));
exception when others then return 'local';
end $$;

create or replace function public._staff(p_session text)
returns public.staff language sql stable security definer set search_path = public as $$
  select s.* from public.staff s join public.staff_sessions ss on ss.staff_id = s.id
  where ss.token = p_session and s.active and (ss.expires_at is null or ss.expires_at > now())
$$;

create or replace function public.staff_login(p_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; tok text; v_net text := public._staff_net(); n int; hrs int; ok boolean; known boolean;
begin
  delete from public.staff_login_failures where at < now() - interval '1 day';
  select count(*) into n from public.staff_login_failures f where f.net = v_net and f.at > now() - interval '15 minutes';
  if n >= 10 then
    perform public._audit_ev('necunoscut', '—', 'Autentificare blocată', 'prea multe PIN-uri greșite din aceeași rețea; încearcă peste 15 minute', 'denied', null, 'ecran');
    return public._err('too_many_attempts');
  end if;
  select * into s from public.staff where pin = trim(coalesce(p_pin, ''));
  known := found;
  ok := known and s.active;
  if not ok then
    insert into public.staff_login_failures(net) values (v_net);
    perform public._audit_ev(case when known then s.name else 'necunoscut' end, case when known then s.role else '—' end, 'Autentificare eșuată',
      case when known then 'cont dezactivat' else 'PIN greșit' end, 'denied', null, 'ecran');
    return public._err('invalid_pin');
  end if;
  hrs := case when s.role in ('owner', 'finance') then 8 else 12 end;
  tok := encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.staff_sessions(token, staff_id, expires_at) values (tok, s.id, now() + make_interval(hours => hrs));
  perform public._audit_ev(s.name, s.role, 'Autentificare în consolă', 'sesiune de ' || hrs || ' ore', 'allowed', null, 'ecran');
  return jsonb_build_object('ok', true, 'session', tok, 'name', s.name, 'role', s.role, 'expires_at', now() + make_interval(hours => hrs));
end $$;

create or replace function public.staff_logout(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  delete from public.staff_sessions where token = p_session;
  if s.id is not null then perform public._audit_ev(s.name, s.role, 'Ieșire din consolă', 'sesiunea închisă pe server', 'allowed', null, 'ecran'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ PPL: profiles and memberships with dates
alter table public.staff add column if not exists phone text;
alter table public.staff add column if not exists email text;
alter table public.staff add column if not exists kind text not null default 'staff';
alter table public.staff add column if not exists company text;
alter table public.staff add column if not exists languages text[] not null default '{}';
alter table public.staff add column if not exists emergency text;
alter table public.staff add column if not exists licences jsonb not null default '[]'::jsonb;
alter table public.event_staff add column if not exists starts_on date;
alter table public.event_staff add column if not exists ends_on date;

-- demo profiles (fictional contacts, reserved .example domain)
update public.staff set phone = '0700 000 101', email = 'andreea@nibiru.example', kind = 'staff', company = 'NIBIRU', languages = '{ro,en}',
  emergency = 'Mihai P. · 0700 000 901' where pin = '202601' and phone is null;
update public.staff set phone = '0700 000 102', email = 'mihai@nibiru.example', kind = 'staff', company = 'NIBIRU', languages = '{ro,en}' where pin = '202602' and phone is null;
update public.staff set phone = '0700 000 103', email = 'ioana@voluntari.example', kind = 'volunteer', company = 'Voluntari NIBIRU', languages = '{ro}' where pin = '202603' and phone is null;
update public.staff set phone = '0700 000 104', email = 'radu@securpro.example', kind = 'contractor', company = 'SecurPro SRL', languages = '{ro,en}',
  licences = '[{"name":"Atestat agent de securitate","expires":"2027-09-30"},{"name":"Prim ajutor","expires":"2027-03-31"}]'::jsonb,
  emergency = 'Ana R. · 0700 000 904' where pin = '202604' and phone is null;
update public.staff set phone = '0700 000 105', email = 'bianca@beachplease.example', kind = 'staff', company = 'Beach, Please!', languages = '{ro,en,fr}' where pin = '202605' and phone is null;
update public.staff set phone = '0700 000 1' || (row_number) , kind = 'contractor', company = 'SecurPro SRL', languages = '{ro}',
  licences = case when s.name like 'Paul%' then '[{"name":"Atestat agent de securitate","expires":"2027-01-15"}]'::jsonb
                  else '[{"name":"Atestat agent de securitate","expires":"2028-05-31"}]'::jsonb end
from (select id, 10 + row_number() over (order by created_at) as row_number from public.staff where role = 'gate' and pin <> '202603') x, public.staff s
where public.staff.id = x.id and s.id = x.id and public.staff.phone is null;
update public.event_staff es set starts_on = '2026-11-01', ends_on = (select coalesce(e.ends_at, e.starts_at)::date + 1 from public.events e where e.id = es.event_id)
where es.starts_on is null and es.ends_on is null;

-- access starts and stops on the membership's dates (owner and finance see every event, as before)
create or replace function public._member_now(p_starts date, p_ends date)
returns boolean language sql stable as $$ select (p_starts is null or p_starts <= current_date) and (p_ends is null or p_ends >= current_date) $$;
create or replace function public._sees_event(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and (s.role in ('owner', 'finance')
    or exists (select 1 from public.event_staff es where es.event_id = p_event and es.staff_id = s.id and public._member_now(es.starts_on, es.ends_on)))
$$;
create or replace function public._runs_event(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and (s.role = 'owner'
    or (s.role = 'manager' and exists (select 1 from public.event_staff es where es.event_id = p_event and es.staff_id = s.id and public._member_now(es.starts_on, es.ends_on))))
$$;

-- who may change a person: the owner and brand admins (anyone but the owner); a manager the coordinators and scanners on
-- the events they run; a coordinator the scanners who report to them
create or replace function public._may_edit_person(s public.staff, t public.staff)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and t.id is not null and t.role <> 'owner' and s.id <> t.id and (
    s.role = 'owner'
    or exists (select 1 from public.brand_admins a where a.staff_id = s.id)
    or (s.role = 'manager' and t.role in ('ops', 'gate') and exists (select 1 from public.event_staff a join public.event_staff b on a.event_id = b.event_id
          where a.staff_id = s.id and b.staff_id = t.id and public._runs_event(s, a.event_id)))
    or (s.role = 'ops' and t.role = 'gate' and t.reports_to = s.id))
$$;

create or replace function public._person_json(s public.staff, t public.staff)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'name', t.name, 'role', t.role, 'title', t.title, 'active', t.active, 'kind', t.kind, 'company', t.company,
    'languages', t.languages, 'licences', t.licences, 'deactivated_at', t.deactivated_at, 'deactivated_by', t.deactivated_by,
    'reports_to', (select name from public.staff b where b.id = t.reports_to), 'reports_to_id', t.reports_to,
    -- contact details only for who manages this person or the person themselves (PRV-1)
    'phone', case when s.id = t.id or s.role = 'owner' or public._may_edit_person(s, t) then t.phone end,
    'email', case when s.id = t.id or s.role = 'owner' or public._may_edit_person(s, t) then t.email end,
    'emergency', case when s.id = t.id or s.role = 'owner' or public._may_edit_person(s, t) then t.emergency end,
    'can_edit', public._may_edit_person(s, t), 'brand_admin', exists (select 1 from public.brand_admins a where a.staff_id = t.id),
    'sessions', (select count(*) from public.staff_sessions ss where ss.staff_id = t.id and (ss.expires_at is null or ss.expires_at > now())),
    'memberships', (select coalesce(jsonb_agg(jsonb_build_object('slug', e.slug, 'name', e.name, 'starts_on', es.starts_on, 'ends_on', es.ends_on,
        'now', public._member_now(es.starts_on, es.ends_on), 'brand', b.name) order by e.starts_at), '[]'::jsonb)
      from public.event_staff es join public.events e on e.id = es.event_id left join public.brands b on b.id = e.brand_id where es.staff_id = t.id))
$$;

create or replace function public.console_people(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; wide boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'gate' then return public._err('permission_denied'); end if;
  wide := s.role in ('owner', 'finance') or exists (select 1 from public.brand_admins a where a.staff_id = s.id);
  return jsonb_build_object('ok', true, 'me', s.id, 'wide', wide, 'can_import', s.role in ('owner', 'manager', 'ops'),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('slug', e.slug, 'name', e.name) order by e.starts_at), '[]'::jsonb)
      from public.events e where not e.is_loadtest and public._sees_event(s, e.id)),
    'people', (select coalesce(jsonb_agg(public._person_json(s, t) order by array_position(array['owner', 'manager', 'finance', 'ops', 'gate'], t.role), t.name), '[]'::jsonb)
      from public.staff t where wide or t.id = s.id or public._may_edit_person(s, t)
        or (s.role = 'manager' and (exists (select 1 from public.event_staff a join public.event_staff b on a.event_id = b.event_id where a.staff_id = s.id and b.staff_id = t.id)
          or (t.role in ('ops', 'gate') and not exists (select 1 from public.event_staff x where x.staff_id = t.id))))
        or (s.role = 'ops' and t.id = s.reports_to)));
end $$;

-- edit a profile; every changed field goes into the audit log as before → after (the person's history)
create or replace function public.console_person_save(p_session text, p_staff uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.staff; n public.staff; ch text[] := '{}'; r text; rid uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.staff where id = p_staff;
  if not found then return public._err('bad_request'); end if;
  if not public._may_edit_person(s, t) then
    perform public._audit_ev(s.name, s.role, 'Încercare modificare profil', t.name, 'denied', null, 'ecran');
    return public._err('permission_denied');
  end if;
  n := t;
  if p_patch ? 'title' then n.title := nullif(left(trim(p_patch->>'title'), 60), ''); end if;
  if p_patch ? 'phone' then n.phone := nullif(left(trim(p_patch->>'phone'), 30), ''); end if;
  if p_patch ? 'email' then n.email := nullif(left(lower(trim(p_patch->>'email')), 120), ''); end if;
  if p_patch ? 'company' then n.company := nullif(left(trim(p_patch->>'company'), 80), ''); end if;
  if p_patch ? 'emergency' then n.emergency := nullif(left(trim(p_patch->>'emergency'), 120), ''); end if;
  if p_patch ? 'kind' then
    if p_patch->>'kind' not in ('staff', 'contractor', 'vendor', 'volunteer', 'artist', 'press') then return public._err('bad_request'); end if;
    n.kind := p_patch->>'kind';
  end if;
  if jsonb_typeof(p_patch->'languages') = 'array' then n.languages := array(select left(lower(trim(x)), 5) from jsonb_array_elements_text(p_patch->'languages') x where trim(x) <> '' limit 8); end if;
  if jsonb_typeof(p_patch->'licences') = 'array' then n.licences := (select coalesce(jsonb_agg(jsonb_build_object('name', left(x->>'name', 80), 'expires', nullif(x->>'expires', ''))), '[]'::jsonb)
    from (select x from jsonb_array_elements(p_patch->'licences') x where coalesce(trim(x->>'name'), '') <> '' limit 8) q); end if;
  if p_patch ? 'role' then
    r := p_patch->>'role';
    if r not in ('manager', 'finance', 'ops', 'gate') then return public._err('bad_request'); end if;
    if r <> t.role and not (s.role = 'owner' or exists (select 1 from public.brand_admins a where a.staff_id = s.id)) then return public._err('permission_denied'); end if;
    n.role := r;
  end if;
  if p_patch ? 'reports_to' then
    rid := nullif(p_patch->>'reports_to', '')::uuid;
    if rid = t.id then return public._err('bad_request'); end if;
    n.reports_to := rid;
  end if;
  if n.title is distinct from t.title then ch := ch || ('titlu: ' || coalesce(t.title, '—') || ' → ' || coalesce(n.title, '—')); end if;
  if n.role is distinct from t.role then ch := ch || ('rol: ' || public._role_ro(t.role) || ' → ' || public._role_ro(n.role)); end if;
  if n.reports_to is distinct from t.reports_to then ch := ch || ('șef: ' || coalesce(split_part((select name from public.staff where id = t.reports_to), ' ·', 1), '—')
    || ' → ' || coalesce(split_part((select name from public.staff where id = n.reports_to), ' ·', 1), '—')); end if;
  if n.kind is distinct from t.kind then ch := ch || ('tip: ' || t.kind || ' → ' || n.kind); end if;
  if n.company is distinct from t.company then ch := ch || ('firmă: ' || coalesce(t.company, '—') || ' → ' || coalesce(n.company, '—')); end if;
  if n.phone is distinct from t.phone or n.email is distinct from t.email or n.emergency is distinct from t.emergency then ch := ch || 'contacte'::text; end if;
  if n.languages is distinct from t.languages then ch := ch || ('limbi: ' || array_to_string(n.languages, ', ')); end if;
  if n.licences is distinct from t.licences then ch := ch || 'licențe'::text; end if;
  if cardinality(ch) = 0 then return jsonb_build_object('ok', true, 'changed', 0); end if;
  update public.staff set title = n.title, phone = n.phone, email = n.email, company = n.company, emergency = n.emergency, kind = n.kind,
    languages = n.languages, licences = n.licences, role = n.role, reports_to = n.reports_to where id = t.id;
  perform public._audit_ev(s.name, s.role, 'Profil modificat', split_part(t.name, ' ·', 1) || ': ' || array_to_string(ch, ' · '), 'allowed', null, 'ecran');
  return jsonb_build_object('ok', true, 'changed', cardinality(ch));
end $$;

-- deactivate: every membership ends today, every session closes, the history stays (016 also revokes credentials)
create or replace function public.console_person_active(p_session text, p_staff uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.staff; nm int; ns int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.staff where id = p_staff;
  if not found then return public._err('bad_request'); end if;
  if not public._may_edit_person(s, t) then
    perform public._audit_ev(s.name, s.role, 'Încercare dezactivare', t.name, 'denied', null, 'ecran');
    return public._err('permission_denied');
  end if;
  if coalesce(p_on, false) then
    update public.staff set active = true, deactivated_at = null, deactivated_by = null where id = t.id;
    perform public._audit_ev(s.name, s.role, 'Persoană reactivată', split_part(t.name, ' ·', 1) || ' (apartenențele trebuie date din nou)', 'allowed', null, 'ecran');
    return jsonb_build_object('ok', true);
  end if;
  update public.event_staff set ends_on = current_date - 1 where staff_id = t.id and (ends_on is null or ends_on >= current_date);
  get diagnostics nm = row_count;
  delete from public.staff_sessions where staff_id = t.id;
  get diagnostics ns = row_count;
  update public.staff set active = false, deactivated_at = now(), deactivated_by = split_part(s.name, ' ·', 1) where id = t.id;
  perform public._audit_ev(s.name, s.role, 'Persoană dezactivată', split_part(t.name, ' ·', 1) || ': ' || nm || ' apartenențe încheiate, ' || ns || ' sesiuni închise', 'allowed', null, 'ecran');
  return jsonb_build_object('ok', true, 'memberships', nm, 'sessions', ns);
end $$;

-- end someone's sessions (IAM-4)
create or replace function public.console_sessions_end(p_session text, p_staff uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.staff; n int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.staff where id = p_staff;
  if not found then return public._err('bad_request'); end if;
  if not public._may_edit_person(s, t) then return public._err('permission_denied'); end if;
  delete from public.staff_sessions where staff_id = t.id;
  get diagnostics n = row_count;
  perform public._audit_ev(s.name, s.role, 'Sesiuni închise', split_part(t.name, ' ·', 1) || ': ' || n || ' sesiuni', 'allowed', null, 'ecran');
  return jsonb_build_object('ok', true, 'sessions', n);
end $$;

-- membership dates on one event (whoever runs it)
create or replace function public.console_membership(p_session text, p_staff uuid, p_slug text, p_starts date, p_ends date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; t public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  select * into t from public.staff where id = p_staff;
  if not found or not (public._runs_event(s, e.id) or public._is_brand_admin(s, e.brand_id)) then return public._err('permission_denied'); end if;
  if p_starts is not null and p_ends is not null and p_ends < p_starts then return public._err('bad_request'); end if;
  update public.event_staff set starts_on = p_starts, ends_on = p_ends where event_id = e.id and staff_id = t.id;
  if not found then return public._err('bad_request'); end if;
  perform public._audit_ev(s.name, s.role, 'Perioadă de acces', split_part(t.name, ' ·', 1) || ' la ' || e.name || ': '
    || coalesce(to_char(p_starts, 'DD.MM.YYYY'), 'oricând') || ' → ' || coalesce(to_char(p_ends, 'DD.MM.YYYY'), 'fără sfârșit'), 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

-- bulk import with a preview (PPL-5): rows [{name, role, phone, email, kind, company, slug, title}]; p_apply false = preview
create or replace function public.console_people_import(p_session text, p_rows jsonb, p_apply boolean)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; x jsonb; v_out jsonb := '[]'::jsonb; e public.events; err text; nid uuid; v_pin text; ok int := 0; made jsonb := '[]'::jsonb; r text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role not in ('owner', 'manager', 'ops') then return public._err('permission_denied'); end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 200 then return public._err('bad_request'); end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    err := null; e := null; r := coalesce(nullif(x->>'role', ''), 'gate');
    if length(trim(coalesce(x->>'name', ''))) < 3 then err := 'numele lipsește';
    elsif r not in ('ops', 'gate') or (s.role = 'ops' and r <> 'gate') then err := 'rol nepermis: ' || r;
    else
      select * into e from public.events where slug = x->>'slug';
      if e.id is null then err := 'eveniment necunoscut';
      elsif not (public._runs_event(s, e.id) or (s.role = 'ops' and public._sees_event(s, e.id))) then err := 'nu lucrezi la acest eveniment';
      end if;
    end if;
    if err is null then ok := ok + 1; end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('name', trim(x->>'name'), 'role', r, 'event', e.name, 'error', err));
    if p_apply and err is null then
      loop
        v_pin := lpad((floor(random() * 900000) + 100000)::int::text, 6, '0');
        exit when not exists (select 1 from public.staff st where st.pin = v_pin);
      end loop;
      insert into public.staff(name, role, pin, invited_by, title, reports_to, phone, email, kind, company)
      values (left(trim(x->>'name'), 60) || ' · ' || public._role_ro(r), r, v_pin, s.name, nullif(left(trim(coalesce(x->>'title', '')), 60), ''), s.id,
              nullif(left(trim(coalesce(x->>'phone', '')), 30), ''), nullif(left(lower(trim(coalesce(x->>'email', ''))), 120), ''),
              case when x->>'kind' in ('staff', 'contractor', 'vendor', 'volunteer', 'artist', 'press') then x->>'kind' else 'contractor' end,
              nullif(left(trim(coalesce(x->>'company', '')), 80), ''))
      returning id into nid;
      insert into public.event_staff(event_id, staff_id, added_by, starts_on, ends_on)
      values (e.id, nid, s.name, current_date, coalesce(e.ends_at, e.starts_at)::date + 1) on conflict do nothing;
      made := made || jsonb_build_array(jsonb_build_object('name', trim(x->>'name'), 'pin', v_pin));
    end if;
  end loop;
  if p_apply then
    perform public._audit_ev(s.name, s.role, 'Import oameni', ok || ' persoane adăugate dintr-un tabel', 'allowed', null, 'ecran');
  end if;
  return jsonb_build_object('ok', true, 'rows', v_out, 'valid', ok, 'created', made);
end $$;

-- ================================================================ PRM: actions, role templates, scoped grants
create or replace function public._perm_catalog()
returns jsonb language sql immutable as $$ select '[
  {"key":"event.view","label":"Vede evenimentul","group":"Evenimente"},
  {"key":"event.plan","label":"Lucrează în plan","group":"Evenimente"},
  {"key":"event.publish","label":"Creează și anunță evenimente","group":"Evenimente"},
  {"key":"tickets.price","label":"Schimbă un preț","group":"Bilete"},
  {"key":"tickets.types","label":"Tipuri de bilete și valuri","group":"Bilete"},
  {"key":"sale.mode","label":"Schimbă modul de vânzare","group":"Bilete"},
  {"key":"resale.rules","label":"Regulile de revânzare","group":"Bilete"},
  {"key":"money.view","label":"Vede încasările","group":"Bani"},
  {"key":"money.company","label":"Totalurile companiei","group":"Bani"},
  {"key":"money.settle","label":"Îngheață decontul","group":"Bani"},
  {"key":"team.invite","label":"Aduce oameni","group":"Oameni"},
  {"key":"team.edit","label":"Editează și dezactivează oameni","group":"Oameni"},
  {"key":"credentials.request","label":"Cere acreditări","group":"Acces"},
  {"key":"credentials.approve","label":"Aprobă acreditări","group":"Acces"},
  {"key":"gate.scan","label":"Scanează la poartă","group":"Acces"},
  {"key":"gate.shifts","label":"Pune oameni pe ture","group":"Acces"},
  {"key":"approvals.decide","label":"Aprobă cereri","group":"Control"},
  {"key":"rules.edit","label":"Schimbă regulile și politicile","group":"Control"},
  {"key":"audit.view","label":"Citește jurnalul","group":"Control"}]'::jsonb $$;

create or replace function public._perm_roles()
returns jsonb language sql immutable as $$ select '{
  "admin":{"label":"Admin","actions":["event.view","event.plan","event.publish","tickets.price","tickets.types","sale.mode","resale.rules","money.view","money.settle","team.invite","team.edit","credentials.request","credentials.approve","gate.scan","gate.shifts","approvals.decide","rules.edit","audit.view"]},
  "event_manager":{"label":"Manager de eveniment","actions":["event.view","event.plan","event.publish","tickets.price","tickets.types","sale.mode","resale.rules","money.view","team.invite","team.edit","credentials.request","gate.scan","gate.shifts","approvals.decide","audit.view"]},
  "area_manager":{"label":"Manager de zonă","actions":["event.view","event.plan","team.invite","credentials.request","gate.scan","gate.shifts","approvals.decide"]},
  "finance":{"label":"Finanțe","actions":["event.view","money.view","money.settle","audit.view"]},
  "access_coordinator":{"label":"Coordonator acces","actions":["event.view","event.plan","team.invite","credentials.request","gate.scan","gate.shifts"]},
  "scanner":{"label":"Scanner","actions":["event.view","gate.scan"]},
  "accreditation_officer":{"label":"Ofițer de acreditare","actions":["event.view","credentials.request","credentials.approve"]},
  "viewer":{"label":"Vizualizare","actions":["event.view"]}}'::jsonb $$;

create table if not exists public.perm_grants (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.staff(id) on delete cascade,
  role_key text not null,
  scope_type text not null check (scope_type in ('group', 'brand', 'event', 'gate_group', 'area')),
  scope_ref text not null,          -- brand slug, event slug, or "<event slug>:<gate group or area key>"
  scope_label text not null,
  granted_by text,
  created_at timestamptz not null default now(),
  unique (staff_id, role_key, scope_type, scope_ref)
);
alter table public.perm_grants enable row level security;

-- the demo's grants, written as the target model would hold them (seeded once)
insert into public.perm_grants(staff_id, role_key, scope_type, scope_ref, scope_label, granted_by)
select x.staff_id, x.role_key, x.scope_type, x.scope_ref, x.scope_label, 'sistem' from (
  select st.id as staff_id, 'admin' as role_key, 'brand' as scope_type, 'beach-please' as scope_ref, 'Beach, Please!' as scope_label from public.staff st where st.pin = '202605'
  union all select st.id, 'accreditation_officer', 'brand', 'beach-please', 'Beach, Please!' from public.staff st where st.pin = '202605'
  union all select st.id, 'finance', 'brand', b.slug, b.name from public.staff st, public.brands b where st.role = 'finance' and b.parent_id is not null
  union all select es.staff_id, 'event_manager', 'event', e.slug, e.name from public.event_staff es join public.staff st on st.id = es.staff_id join public.events e on e.id = es.event_id where st.role = 'manager' and st.pin <> '202605'
  union all select st.id, 'access_coordinator', 'gate_group', 'beach-please-2027:nord', 'Beach, Please! 2027 · porțile Nord' from public.staff st where st.pin = '202604'
  union all select st.id, 'access_coordinator', 'event', 'sunset-session', 'Sunset Session' from public.staff st where st.pin = '202604'
  union all select es.staff_id, 'scanner', case when st.title ilike '%nord%' and e.slug = 'beach-please-2027' then 'gate_group' when st.title ilike '%sud%' and e.slug = 'beach-please-2027' then 'gate_group' else 'event' end,
      case when st.title ilike '%nord%' and e.slug = 'beach-please-2027' then e.slug || ':nord' when st.title ilike '%sud%' and e.slug = 'beach-please-2027' then e.slug || ':sud' else e.slug end,
      case when st.title ilike '%nord%' and e.slug = 'beach-please-2027' then e.name || ' · porțile Nord' when st.title ilike '%sud%' and e.slug = 'beach-please-2027' then e.name || ' · porțile Sud' else e.name end
    from public.event_staff es join public.staff st on st.id = es.staff_id join public.events e on e.id = es.event_id where st.role = 'gate') x
where not exists (select 1 from public.perm_grants)
on conflict do nothing;

-- the owner (admin of the group) and finance people, whenever they are created
create or replace function public._grant_on_staff()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role = 'owner' then
    insert into public.perm_grants(staff_id, role_key, scope_type, scope_ref, scope_label, granted_by)
    values (new.id, 'admin', 'group', 'grup', coalesce((select name from public.brands where parent_id is null limit 1), 'Grupul'), 'sistem') on conflict do nothing;
    insert into public.brand_admins(brand_id, staff_id) select b.id, new.id from public.brands b where b.slug in ('grup', 'nibiru') on conflict do nothing;
    update public.staff set reports_to = new.id where pin = '202605' and reports_to is null;
  elsif new.role = 'finance' then
    insert into public.perm_grants(staff_id, role_key, scope_type, scope_ref, scope_label, granted_by)
    select new.id, 'finance', 'brand', b.slug, b.name, 'sistem' from public.brands b where b.parent_id is not null on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists staff_grant on public.staff;
create trigger staff_grant after insert on public.staff for each row execute function public._grant_on_staff();
insert into public.perm_grants(staff_id, role_key, scope_type, scope_ref, scope_label, granted_by)
select st.id, 'admin', 'group', 'grup', 'NIBIRU Group', 'sistem' from public.staff st where st.role = 'owner' on conflict do nothing;

-- new people get the grant their role implies on the event they join (keeps the explorer true to the old checks)
create or replace function public._grant_on_join()
returns trigger language plpgsql security definer set search_path = public as $$
declare st public.staff; e public.events; rk text;
begin
  select * into st from public.staff where id = new.staff_id;
  select * into e from public.events where id = new.event_id;
  rk := case st.role when 'manager' then 'event_manager' when 'ops' then 'access_coordinator' when 'gate' then 'scanner' else null end;
  if rk is not null then
    insert into public.perm_grants(staff_id, role_key, scope_type, scope_ref, scope_label, granted_by)
    values (st.id, rk, 'event', e.slug, e.name, coalesce(new.added_by, 'sistem')) on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists event_staff_grant on public.event_staff;
create trigger event_staff_grant after insert on public.event_staff for each row execute function public._grant_on_join();

-- does a grant's scope cover an event? (gate groups and areas cover part of it)
create or replace function public._scope_covers(g public.perm_grants, e public.events)
returns text language sql stable security definer set search_path = public as $$
  select case g.scope_type
    when 'group' then 'full'
    when 'brand' then case when (select slug from public.brands where id = e.brand_id) = g.scope_ref then 'full' end
    when 'event' then case when g.scope_ref = e.slug then 'full' end
    else case when split_part(g.scope_ref, ':', 1) = e.slug then 'part' end end
$$;

create or replace function public.console_perm_who(p_session text, p_action text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'gate' then return public._err('permission_denied'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  return jsonb_build_object('ok', true, 'catalog', public._perm_catalog(), 'event', e.name,
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role, 'grant', public._perm_roles()->g.role_key->>'label',
        'scope', g.scope_label, 'part', public._scope_covers(g, e) = 'part', 'active', st.active) order by public._scope_covers(g, e), st.name), '[]'::jsonb)
      from public.perm_grants g join public.staff st on st.id = g.staff_id
      where public._perm_roles()->g.role_key->'actions' ? p_action and public._scope_covers(g, e) is not null and st.active));
end $$;

create or replace function public.console_perm_what(p_session text, p_staff uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'gate' and s.id <> p_staff then return public._err('permission_denied'); end if;
  select * into t from public.staff where id = p_staff;
  if not found then return public._err('bad_request'); end if;
  return jsonb_build_object('ok', true, 'name', t.name, 'catalog', public._perm_catalog(), 'roles', public._perm_roles(),
    'can_grant', s.role = 'owner' or exists (select 1 from public.brand_admins a where a.staff_id = s.id),
    'grants', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'role', g.role_key, 'label', public._perm_roles()->g.role_key->>'label', 'scope_type', g.scope_type,
        'scope', g.scope_label, 'actions', public._perm_roles()->g.role_key->'actions', 'by', g.granted_by) order by g.created_at), '[]'::jsonb)
      from public.perm_grants g where g.staff_id = t.id));
end $$;

-- grant or remove a role in a scope: the owner anywhere; a brand admin inside their brand, never "admin" on the group (PRM-7)
create or replace function public.console_perm_grant(p_session text, p_staff uuid, p_role text, p_scope_type text, p_scope_ref text, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.staff; lbl text; b public.brands; e public.events; bslug text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.staff where id = p_staff;
  if not found or not (public._perm_roles() ? p_role) or p_scope_type not in ('group', 'brand', 'event', 'gate_group', 'area') then return public._err('bad_request'); end if;
  if p_scope_type = 'group' then lbl := (select name from public.brands where parent_id is null limit 1); bslug := null;
  elsif p_scope_type = 'brand' then select * into b from public.brands where slug = p_scope_ref and parent_id is not null; lbl := b.name; bslug := b.slug;
  else
    select * into e from public.events where slug = split_part(p_scope_ref, ':', 1);
    lbl := e.name || case when p_scope_ref like '%:%' then ' · ' || split_part(p_scope_ref, ':', 2) else '' end;
    bslug := (select slug from public.brands where id = e.brand_id);
  end if;
  if lbl is null then return public._err('bad_request'); end if;
  if not (s.role = 'owner' or (p_scope_type <> 'group' and exists (select 1 from public.brand_admins a join public.brands x on x.id = a.brand_id where a.staff_id = s.id and x.slug = bslug))) then
    perform public._audit_ev(s.name, s.role, 'Încercare schimbare drepturi', split_part(t.name, ' ·', 1) || ': ' || p_role || ' · ' || lbl, 'denied', null, 'ecran');
    return public._err('permission_denied');
  end if;
  if coalesce(p_on, true) then
    insert into public.perm_grants(staff_id, role_key, scope_type, scope_ref, scope_label, granted_by) values (t.id, p_role, p_scope_type, p_scope_ref, lbl, s.name) on conflict do nothing;
  else
    delete from public.perm_grants where staff_id = t.id and role_key = p_role and scope_type = p_scope_type and scope_ref = p_scope_ref;
  end if;
  perform public._audit_ev(s.name, s.role, case when coalesce(p_on, true) then 'Drept acordat' else 'Drept retras' end,
    split_part(t.name, ' ·', 1) || ': ' || (public._perm_roles()->p_role->>'label') || ' · ' || lbl, 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ ORG functions
create or replace function public.console_org(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; g public.brands;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'gate' then return public._err('permission_denied'); end if;
  select * into g from public.brands where parent_id is null order by created_at limit 1;
  return jsonb_build_object('ok', true, 'can_add', s.role = 'owner',
    'group', jsonb_build_object('slug', g.slug, 'name', g.name, 'rules', public._org_rules(),
      'admins', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name)), '[]'::jsonb) from public.brand_admins a join public.staff st on st.id = a.staff_id where a.brand_id = g.id)),
    'staff', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role) order by st.name), '[]'::jsonb) from public.staff st where st.active and st.role in ('owner', 'manager', 'finance')),
    'brands', (select coalesce(jsonb_agg(jsonb_build_object('slug', b.slug, 'name', b.name, 'own_rules', b.rules, 'rules', public._brand_rules(b.id), 'defaults', b.defaults,
        'can_edit', public._is_brand_admin(s, b.id),
        'admins', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'deputy', d.name, 'deputy_id', a.deputy_id, 'deputy_until', a.deputy_until,
            'deputy_now', a.deputy_until > now()) order by a.created_at), '[]'::jsonb)
          from public.brand_admins a join public.staff st on st.id = a.staff_id left join public.staff d on d.id = a.deputy_id where a.brand_id = b.id),
        'approver', (select name from public.staff where id = public._brand_approver(b.id)),
        'events', (select coalesce(jsonb_agg(jsonb_build_object('slug', e.slug, 'name', e.name, 'status', public._event_status(e), 'starts_at', e.starts_at,
            'sold', (select coalesce(sum(sold), 0) from public.ticket_types t where t.event_id = e.id and not t.addon), 'capacity', public._event_capacity(e.id),
            'resale_cap_pct', e.resale_cap_pct, 'sees', public._sees_event(s, e.id)) order by e.starts_at), '[]'::jsonb)
          from public.events e where e.brand_id = b.id and not e.is_loadtest)) order by b.created_at), '[]'::jsonb)
      from public.brands b where b.parent_id = g.id));
end $$;

create or replace function public.console_brand_add(p_session text, p_name text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; nm text := left(trim(coalesce(p_name, '')), 60); sl text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role <> 'owner' then
    perform public._audit_ev(s.name, s.role, 'Încercare adăugare brand', nm, 'denied', null, 'ecran');
    return public._err('permission_denied');
  end if;
  if length(nm) < 2 then return public._err('bad_request'); end if;
  if (select count(*) from public.brands) >= 12 then return public._err('bad_request'); end if;
  sl := trim(both '-' from regexp_replace(lower(nm), '[^a-z0-9]+', '-', 'g'));
  if sl = '' or exists (select 1 from public.brands where slug = sl) then sl := sl || '-' || substr(encode(extensions.gen_random_bytes(2), 'hex'), 1, 4); end if;
  insert into public.brands(slug, name, parent_id, created_by) values (sl, nm, public._group_id(), s.name);
  perform public._audit_ev(s.name, s.role, 'Brand adăugat', nm, 'allowed', null, 'ecran');
  return jsonb_build_object('ok', true, 'slug', sl);
end $$;

-- a brand's own rules (only stricter than the group's) and its defaults: the owner or that brand's admin
create or replace function public.console_brand_save(p_session text, p_slug text, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; b public.brands; g jsonb := public._org_rules(); cap int; mx int; pr jsonb := '[]'::jsonb; x text; nr jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into b from public.brands where slug = p_slug and parent_id is not null;
  if not found then return public._err('bad_request'); end if;
  if not public._is_brand_admin(s, b.id) then
    perform public._audit_ev(s.name, s.role, 'Încercare modificare brand', b.name, 'denied', null, 'ecran');
    return public._err('permission_denied');
  end if;
  begin
    cap := nullif(round(coalesce(nullif(p_patch->>'resale_cap_max', ''), '0')::numeric)::int, 0);
    mx := nullif(round(coalesce(nullif(p_patch->>'max_per_person_max', ''), '0')::numeric)::int, 0);
  exception when others then return public._err('bad_request'); end;
  if cap is not null and (cap < 100 or cap > (g->>'resale_cap_max')::int) then return public._err('org_rule', jsonb_build_object('max', (g->>'resale_cap_max')::int)); end if;
  if mx is not null and (mx < 1 or mx > (g->>'max_per_person_max')::int) then return public._err('bad_request'); end if;
  if jsonb_typeof(p_patch->'principles') = 'array' then
    for x in select trim(v) from jsonb_array_elements_text(p_patch->'principles') v limit 8 loop
      if length(x) > 0 then pr := pr || to_jsonb(left(x, 200)); end if;
    end loop;
  end if;
  nr := jsonb_strip_nulls(jsonb_build_object('resale_cap_max', cap, 'max_per_person_max', mx)) || jsonb_build_object('principles', pr);
  update public.brands set rules = nr, name = coalesce(nullif(left(trim(coalesce(p_patch->>'name', '')), 60), ''), name) where id = b.id;
  perform public._audit_ev(s.name, s.role, 'Regulile brandului', b.name || ': revânzare ' || coalesce(b.rules->>'resale_cap_max', 'ca grupul') || ' → ' || coalesce(cap::text, 'ca grupul')
    || ' · bilete de persoană ' || coalesce(b.rules->>'max_per_person_max', 'ca grupul') || ' → ' || coalesce(mx::text, 'ca grupul'), 'allowed', null, 'ecran');
  return jsonb_build_object('ok', true, 'rules', public._brand_rules(b.id));
end $$;

-- name a brand admin (or remove one), with an optional deputy until a date: the owner only (ORG-3, ORG-4)
create or replace function public.console_brand_admin(p_session text, p_slug text, p_staff uuid, p_on boolean, p_deputy uuid default null, p_deputy_until timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; b public.brands; t public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into b from public.brands where slug = p_slug;
  select * into t from public.staff where id = p_staff;
  if b.id is null or t.id is null or t.role = 'gate' then return public._err('bad_request'); end if;
  if not (s.role = 'owner' or (s.id = t.id and exists (select 1 from public.brand_admins a where a.brand_id = b.id and a.staff_id = s.id))) then
    perform public._audit_ev(s.name, s.role, 'Încercare schimbare admin de brand', b.name, 'denied', null, 'ecran');
    return public._err('permission_denied');
  end if;
  if coalesce(p_on, true) then
    insert into public.brand_admins(brand_id, staff_id, deputy_id, deputy_until) values (b.id, t.id, p_deputy, p_deputy_until)
    on conflict (brand_id, staff_id) do update set deputy_id = excluded.deputy_id, deputy_until = excluded.deputy_until;
  else
    if s.id = t.id and s.role <> 'owner' then return public._err('permission_denied'); end if;
    delete from public.brand_admins where brand_id = b.id and staff_id = t.id;
  end if;
  perform public._audit_ev(s.name, s.role, case when coalesce(p_on, true) then 'Admin de brand' else 'Admin de brand scos' end,
    b.name || ': ' || split_part(t.name, ' ·', 1) || coalesce(' · adjunct ' || split_part((select name from public.staff where id = p_deputy), ' ·', 1)
      || ' până pe ' || to_char(p_deputy_until at time zone 'Europe/Bucharest', 'DD.MM.YYYY'), ''), 'allowed', null, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.console_event_brand(p_session text, p_slug text, p_brand text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; b public.brands;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  select * into b from public.brands where slug = p_brand and parent_id is not null;
  if e.id is null or b.id is null then return public._err('bad_request'); end if;
  if s.role <> 'owner' then return public._err('permission_denied'); end if;
  update public.events set brand_id = b.id where id = e.id;
  perform public._audit_ev(s.name, s.role, 'Eveniment mutat la alt brand', e.name || ' → ' || b.name, 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ AUD: search, filters, export, scope
create or replace function public.console_audit_search(p_session text, p_f jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; wide boolean; ev uuid; names text[]; mine uuid[]; f jsonb := coalesce(p_f, '{}'::jsonb);
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role not in ('owner', 'manager', 'finance') then
    perform public._audit_ev(s.name, s.role, 'Încercare citire jurnal', null, 'denied', null, 'ecran');
    return public._err('permission_denied');
  end if;
  wide := s.role in ('owner', 'finance') or exists (select 1 from public.brand_admins a where a.staff_id = s.id and a.brand_id = public._group_id());
  select array_agg(e.id), array_agg(e.name) into mine, names from public.events e where public._sees_event(s, e.id);
  if nullif(f->>'slug', '') is not null then select id into ev from public.events where slug = f->>'slug'; end if;
  if coalesce((f->>'export')::boolean, false) then
    perform public._audit_ev(s.name, s.role, 'Export jurnal (CSV)', coalesce('eveniment: ' || (select name from public.events where id = ev), 'toate rândurile vizibile'), 'allowed', ev, 'ecran');
  end if;
  return jsonb_build_object('ok', true, 'wide', wide,
    'events', (select coalesce(jsonb_agg(jsonb_build_object('slug', e.slug, 'name', e.name) order by e.starts_at), '[]'::jsonb) from public.events e where e.id = any (mine) and not e.is_loadtest),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('at', a.at, 'actor', a.actor, 'role', a.role, 'action', a.action, 'detail', a.detail, 'outcome', a.outcome,
        'route', coalesce(a.route, 'ecran'), 'event', (select name from public.events where id = a.event_id)) order by a.at desc), '[]'::jsonb)
      from (select * from public.audit_log a
        where (wide or a.event_id = any (mine) or a.actor = s.name or (a.event_id is null and exists (select 1 from unnest(names) n where a.detail ilike '%' || n || '%')))
          and (ev is null or a.event_id = ev or (a.event_id is null and a.detail ilike '%' || (select name from public.events where id = ev) || '%'))
          and (nullif(f->>'actor', '') is null or a.actor ilike '%' || (f->>'actor') || '%')
          and (nullif(f->>'outcome', '') is null or a.outcome = f->>'outcome')
          and (nullif(f->>'from', '') is null or a.at >= (f->>'from')::date)
          and (nullif(f->>'to', '') is null or a.at < (f->>'to')::date + 1)
          and (nullif(f->>'q', '') is null or a.action ilike '%' || (f->>'q') || '%' or a.detail ilike '%' || (f->>'q') || '%')
        order by a.at desc limit 500) a));
end $$;

-- ---------------------------------------------------------------- _plan_auto: from 013, patched in 014
create or replace function public._plan_auto(e public.events, p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare n int; cap int; need int; nm text; tmpl int; rule int; b public.event_briefs;
begin
  case p_key
  when 'concept' then
    select * into b from public.event_briefs where event_id = e.id;
    return jsonb_build_object('done', (coalesce(b.audience, '') <> '' and coalesce(b.goals, '') <> '') or length(coalesce(e.description, '')) >= 40,
      'progress', case when coalesce(b.audience, '') <> '' and coalesce(b.goals, '') <> '' then 'brief completat' else 'fără brief' end);
  when 'tickets' then
    select count(*), coalesce(sum(capacity), 0) into n, cap from public.ticket_types where event_id = e.id;
    return jsonb_build_object('done', n > 0, 'progress', n || (case when n = 1 then ' tip' else ' tipuri' end) || ' · ' || public._fmt(public._event_capacity(e.id)) || ' locuri');
  when 'strategy' then
    return case public._scale(e)
      when 'large' then jsonb_build_object('done', e.requires_account and e.registration_required,
        'progress', case when e.requires_account and e.registration_required then 'cont + înscriere + tragere la sorți'
                         when e.requires_account then 'cont obligatoriu, fără înscriere' else 'vânzare fără cont' end)
      when 'medium' then jsonb_build_object('done', true, 'progress', 'coadă cu ordine trasă la sorți')
      else jsonb_build_object('done', true, 'progress', 'vânzare directă') end;
  when 'registration' then
    return jsonb_build_object('done', e.registration_required and coalesce(e.invite_budget, 0) > 0,
      'progress', case when e.registration_required then public._fmt(coalesce(e.invite_budget, 0)) || ' invitații · '
        || public._fmt((select count(*) from public.event_registrations r where r.event_id = e.id)) || ' înscrieri' else 'înscriere oprită' end);
  when 'publish' then
    return jsonb_build_object('done', e.golive_at <= now(), 'progress', case when e.golive_at <= now() then 'în vânzare' else 'start programat' end);
  when 'resale' then
    rule := (public._org_rules(e.id)->>'resale_cap_max')::int;
    tmpl := least((public._size_def(public._scale(e))->>'resale_cap_pct')::int, rule);
    return jsonb_build_object('done', e.resale_enabled and e.resale_cap_pct <= tmpl,
      'progress', case when not e.resale_enabled then 'oprită'
                       else 'activă, plafon ' || e.resale_cap_pct::int || '%'
                         || case when e.resale_cap_pct > rule then ' (regula organizației: cel mult ' || rule || '%)'
                                 when e.resale_cap_pct > tmpl then ' (pentru această mărime: ' || tmpl || '%)' else '' end end);
  when 'finance' then
    select name into nm from public.staff where role = 'finance' order by created_at limit 1;
    return jsonb_build_object('done', nm is not null, 'progress', coalesce(split_part(nm, ' ·', 1), 'nimeni încă'));
  when 'area_managers' then
    need := public._managers_needed(e);
    select count(*) into n from public.staff st join public.event_staff es on es.staff_id = st.id where es.event_id = e.id and st.role = 'manager';
    return jsonb_build_object('done', n >= need, 'progress', n || ' din ' || need || ' manageri', 'have', n, 'need', need);
  when 'ops_lead' then
    need := public._ops_needed(e);
    select count(*), min(split_part(st.name, ' ·', 1)) into n, nm from public.staff st join public.event_staff es on es.staff_id = st.id
      where es.event_id = e.id and st.role = 'ops';
    return jsonb_build_object('done', n >= need, 'have', n, 'need', need,
      'progress', case when need = 1 then coalesce(nm, 'nimeni încă') else n || ' din ' || need || ' coordonatori' end);
  when 'gate_team' then
    need := public._gate_needed(e);
    select count(*) into n from public.staff st join public.event_staff es on es.staff_id = st.id
      where es.event_id = e.id and st.role = 'gate';
    return jsonb_build_object('done', n >= need, 'progress', n || ' din ' || need || ' recomandați', 'have', n, 'need', need);
  else
    return jsonb_build_object('done', false);
  end case;
end $$;

-- ---------------------------------------------------------------- console_resale_settings: from 013, patched in 014
create or replace function public.console_resale_settings(p_session text, p_slug text, p_enabled boolean, p_cap_pct int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; nl int := 0; no int := 0; rule int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  rule := (public._org_rules(e.id)->>'resale_cap_max')::int;   -- the brand's rule (014)
  if not public._runs_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare modificare revânzare', e.name, 'denied');
    return public._err('permission_denied');
  end if;
  if p_cap_pct is null or p_cap_pct < 100 or p_cap_pct > 150 then return public._err('bad_request'); end if;
  if coalesce(p_enabled, true) and p_cap_pct > rule then
    perform public._audit(s.name, s.role, 'Încercare plafon peste regula organizației', e.name || ': ' || p_cap_pct || '% (cel mult ' || rule || '%)', 'denied');
    return public._err('org_rule', jsonb_build_object('max', rule, 'brand', (select name from public.brands where id = e.brand_id)));
  end if;
  update public.events set resale_enabled = coalesce(p_enabled, true), resale_cap_pct = p_cap_pct where id = e.id;
  with gone as (
    update public.resale_listings l set status = 'cancelled', closed_at = now()
    where l.event_id = e.id and l.status = 'open' and (not coalesce(p_enabled, true) or l.price > public._resale_cap(l.ticket_type_id))
    returning l.ticket_id)
  update public.tickets set status = 'valid' where id in (select ticket_id from gone) and status = 'listed';
  get diagnostics nl = row_count;
  update public.resale_orders o set status = 'cancelled', closed_at = now(), close_reason = 'organizer'
  where o.event_id = e.id and o.status = 'open' and (not coalesce(p_enabled, true) or o.max_price > public._resale_cap(o.ticket_type_id));
  get diagnostics no = row_count;
  perform public._audit(s.name, s.role, 'Setări revânzare',
    format('%s: %s, plafon %s%% (era %s%%); retrase: %s anunțuri, %s cereri', e.name,
      case when coalesce(p_enabled, true) then 'activă' else 'oprită' end, p_cap_pct, e.resale_cap_pct::int, nl, no), 'allowed');
  return jsonb_build_object('ok', true, 'withdrawn_listings', nl, 'cancelled_orders', no);
end $$;

-- ---------------------------------------------------------------- console_publish_event: from 013, patched in 014
create or replace function public.console_publish_event(p_session text, p_draft jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; eid uuid; slug text; t jsonb; i int := 0; n int; sc text; strat text; cap_pct int; total int := 0; sz jsonb;
  rules jsonb := public._brand_rules(coalesce((select b.id from public.brands b where b.slug = p_draft->>'brand' and b.parent_id is not null), (select b.id from public.brands b where b.slug = 'nibiru')));
  pri text := nullif(p_draft->>'priority', '');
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
  select count(*) into n from public.events where created_by is not null and created_at > now() - interval '1 day';
  if n >= 40 then return public._err('too_many_events_today'); end if;
  select coalesce(sum(greatest(1, least(coalesce((x->>'capacity')::int, 100), 100000))), 0) into total
    from (select x from jsonb_array_elements(p_draft->'ticket_types') x limit 6) q;
  sc := case when p_draft->>'scale' in ('small', 'medium', 'large') then p_draft->>'scale'
             when p_draft->>'onsale' = 'registration' or total >= 20000 then 'large' when total >= 1000 then 'medium' else 'small' end;
  sz := public._size_def(sc);
  strat := case when p_draft->>'onsale' in ('direct', 'queue', 'registration') then p_draft->>'onsale' else sz->>'onsale' end;
  cap_pct := least(greatest(100, least(coalesce((p_draft->>'resale_cap_pct')::int, (sz->>'resale_cap_pct')::int), 150)), (rules->>'resale_cap_max')::int);
  slug := trim(both '-' from regexp_replace(lower(p_draft->>'name'), '[^a-z0-9]+', '-', 'g'));
  slug := left(slug, 40) || '-' || substr(encode(extensions.gen_random_bytes(3), 'hex'), 1, 4);
  insert into public.events(slug, name, subtitle, venue, starts_at, description, golive_at, admit_per_sec, admit_burst,
                            max_per_person, created_by, scale, requires_account, registration_required, resale_cap_pct)
  values (slug, left(p_draft->>'name', 80), left(p_draft->>'subtitle', 120), left(p_draft->>'venue', 120),
          nullif(p_draft->>'starts_at', '')::timestamptz, left(p_draft->>'description', 1200),
          now() + make_interval(secs => greatest(0, least(coalesce((p_draft->>'golive_in_seconds')::int, 0), 86400))),
          3, 5, least(greatest(1, least(coalesce((p_draft->>'max_per_person')::int, (sz->>'max_per_person')::int), 10)), (rules->>'max_per_person_max')::int),
          s.name, sc, strat = 'registration', strat = 'registration', cap_pct)
  returning id into eid;
  -- the brand the draft names (014), and a private draft when asked (015: announced later)
  update public.events set brand_id = coalesce((select b.id from public.brands b where b.slug = p_draft->>'brand' and b.parent_id is not null), brand_id),
    draft = coalesce((p_draft->>'as_draft')::boolean, false), listed = not coalesce((p_draft->>'as_draft')::boolean, false) where id = eid;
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
  perform public._audit(s.name, s.role, 'Eveniment publicat', (p_draft->>'name') || ' · ' || lower(sz->>'label'), 'allowed');
  return jsonb_build_object('ok', true, 'slug', slug, 'scale', sc);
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
  public.console_audit_search(text, jsonb)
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
