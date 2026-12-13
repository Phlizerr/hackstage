-- New Horizon · 010: the organizer workspace.
-- One console for a 250-seat comedy night and a 138,000-pass festival. Every event has a scale (small / medium / large),
-- and the scale decides the plan: which steps exist, why each matters at that size, and which role owns it.
-- The team is a hierarchy, like real event planning: owner → event manager → access coordinator → gate staff, with
-- finance next to the owner. Managers, coordinators and gate staff see only the events they are assigned to.
-- Safe to re-run. No table holding data is dropped or truncated.

-- ================================================================ roles and the hierarchy
alter table public.staff drop constraint if exists staff_role_check;
alter table public.staff add constraint staff_role_check check (role in ('owner', 'manager', 'finance', 'ops', 'gate'));
alter table public.staff add column if not exists title text;              -- e.g. "Poarta Nord"
alter table public.staff add column if not exists reports_to uuid references public.staff(id) on delete set null;

-- who works on which event (owner and finance see every event; everyone else only these)
create table if not exists public.event_staff (
  event_id uuid not null references public.events(id) on delete cascade,
  staff_id uuid not null references public.staff(id) on delete cascade,
  added_by text,
  created_at timestamptz not null default now(),
  primary key (event_id, staff_id)
);
create index if not exists event_staff_staff_idx on public.event_staff(staff_id);
alter table public.event_staff enable row level security;

-- ================================================================ events: scale and plan state
alter table public.events add column if not exists scale text;
alter table public.events drop constraint if exists events_scale_check;
alter table public.events add constraint events_scale_check check (scale is null or scale in ('small', 'medium', 'large'));

-- the plan's steps are defined in code (_plan_def); this table only keeps what people ticked, assigned or noted
create table if not exists public.event_tasks (
  event_id uuid not null references public.events(id) on delete cascade,
  key text not null,
  done boolean not null default false,
  done_by text,
  done_at timestamptz,
  assignee uuid references public.staff(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (event_id, key)
);
alter table public.event_tasks enable row level security;

-- ================================================================ helpers
create or replace function public._fmt(n numeric)
returns text language sql immutable as $$ select replace(to_char(coalesce(n, 0), 'FM999,999,999,990'), ',', '.') $$;

-- total capacity of the event's real tickets (add-ons such as camping don't get anyone in)
create or replace function public._event_capacity(p_event uuid)
returns int language sql stable security definer set search_path = public as $$
  select coalesce(sum(capacity) filter (where not addon), sum(capacity), 0)::int from public.ticket_types where event_id = p_event
$$;

-- the event's scale: the one chosen, or what its size and sale rules say
create or replace function public._scale(e public.events)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(e.scale, case
    when e.registration_required or public._event_capacity(e.id) >= 20000 then 'large'
    when public._event_capacity(e.id) >= 1000 then 'medium'
    else 'small' end)
$$;

-- scheduled (sale not started) · onsale · soldout · past
create or replace function public._event_status(e public.events)
returns text language sql stable security definer set search_path = public as $$
  select case
    when coalesce(e.ends_at, e.starts_at) is not null and coalesce(e.ends_at, e.starts_at) < now() then 'past'
    when e.golive_at > now() then 'scheduled'
    when (select coalesce(sum(sold + held), 0) from public.ticket_types t where t.event_id = e.id and not t.addon)
         >= public._event_capacity(e.id) and public._event_capacity(e.id) > 0 then 'soldout'
    else 'onsale' end
$$;

-- one scanner for every 1.000 tickets keeps the whole crowd inside in under two hours (at least one, two at a small door)
create or replace function public._gate_needed(e public.events)
returns int language sql stable security definer set search_path = public as $$
  select case when public._scale(e) = 'small' then least(2, greatest(1, ceil(public._event_capacity(e.id) / 200.0)::int))
              else greatest(2, ceil(public._event_capacity(e.id) / 1000.0)::int) end
$$;

create or replace function public._sees_event(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and (s.role in ('owner', 'finance')
    or exists (select 1 from public.event_staff es where es.event_id = p_event and es.staff_id = s.id))
$$;

-- who runs an event: the owner, or a manager assigned to it
create or replace function public._runs_event(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and (s.role = 'owner'
    or (s.role = 'manager' and exists (select 1 from public.event_staff es where es.event_id = p_event and es.staff_id = s.id)))
$$;

create or replace function public._role_ro(r text)
returns text language sql immutable as $$
  select case r when 'owner' then 'Proprietar' when 'manager' then 'Manager eveniment' when 'finance' then 'Finanțe'
                when 'ops' then 'Coordonator acces' when 'gate' then 'Personal poartă' else r end
$$;

-- ================================================================ the plan, per scale
-- key · phase · order · scales it applies to · owner role (and on a small event, where there is no coordinator or
-- finance person) · console section · title · why it matters at each scale
create or replace function public._plan_def()
returns table(key text, phase text, sort int, scales text[], role text, role_small text, section text, title text,
              why_small text, why_medium text, why_large text)
language sql immutable as $$
  values
  ('concept'::text, 'pregatire'::text, 10, array['small', 'medium', 'large'], 'manager'::text, null::text, 'asistent'::text,
   'Conceptul și publicul țintă'::text,
   'Știi pentru cine e seara: de aici pornesc prețul și numărul de bilete.'::text,
   'Publicul țintă decide tipurile de bilete, prețurile și ritmul vânzării.'::text,
   'Fiecare segment de public (abonament, VIP, camping) primește tipul lui de bilet și prețul lui.'::text),
  ('tickets', 'pregatire', 20, array['small', 'medium', 'large'], 'manager', null, 'bilete',
   'Tipuri de bilete, prețuri și capacitate',
   'Un tip sau două de bilet ajung; capacitatea e cât încape în sală.',
   'Două–patru tipuri de bilet, fiecare pentru un segment de public, care adunate dau capacitatea locului.',
   'Abonamente, zone și extra (camping), cu capacități pe zone care respectă planul de siguranță.'),
  ('strategy', 'pregatire', 30, array['small', 'medium', 'large'], 'manager', null, 'vanzare',
   'Cum se vinde',
   'Vânzare directă, fără cont: fanii cumpără în câteva secunde.',
   'Coadă la start, cu ordinea trasă la sorți: cine vine primul nu e un bot mai rapid.',
   'Cont verificat, înscriere și tragere la sorți: cererea depășește de multe ori biletele.'),
  ('registration', 'vanzare', 40, array['large'], 'manager', null, 'vanzare',
   'Înscrierea și numărul de invitații',
   null, null,
   'Câte invitații trimiți decide cât de repede și cât de corect se vinde. Înscrierile suspecte rămân în afara tragerii.'),
  ('bots', 'vanzare', 50, array['medium', 'large'], 'manager', null, 'boti',
   'Protecția anti-bot pentru ziua vânzării',
   null,
   'Boții atacă în primele minute: verifică pragurile înainte de start, nu după.',
   'La un festival boții vin în valuri: pornește modul strict înainte de start și urmărește blocările în timp real.'),
  ('publish', 'vanzare', 60, array['small', 'medium', 'large'], 'manager', null, 'bilete',
   'Pagina evenimentului și startul vânzării',
   'Pagina e gata, vânzarea pornește când spui tu.',
   'Anunți ora startului din timp, ca fanii să intre în sala de așteptare.',
   'Ora startului, sala de așteptare și invitațiile pleacă în aceeași zi, după un plan anunțat public.'),
  ('resale', 'vanzare', 70, array['small', 'medium', 'large'], 'manager', null, 'revanzare',
   'Regulile de revânzare',
   'Cine nu mai poate veni își dă biletul mai departe aici, nu pe grupuri.',
   'Plafonul ține prețurile corecte; tu primești 5% din fiecare revânzare.',
   'La cerere mare, plafonul și contul obligatoriu țin speculanții departe; tu primești 5% din fiecare revânzare.'),
  ('finance', 'echipa', 80, array['medium', 'large'], 'owner', null, 'echipa',
   'Responsabilul financiar',
   null,
   'Cineva urmărește încasările, comisioanele și banii vânzătorilor.',
   'Încasări mari, comisioane și plăți după eveniment: un om dedicat, care vede cifrele, nu și setările.'),
  ('ops_lead', 'echipa', 90, array['medium', 'large'], 'manager', null, 'echipa',
   'Coordonatorul accesului',
   null,
   'Un om care organizează intrarea și echipa de la poartă.',
   'Un coordonator care împarte scanerele pe intrări și răspunde de ele în ziua evenimentului.'),
  ('gate_team', 'echipa', 100, array['small', 'medium', 'large'], 'ops', 'manager', 'echipa',
   'Echipa de la intrare',
   'Unul–doi oameni la ușă ajung. Fiecare are PIN-ul lui și vede doar seara ta.',
   'Un scaner la fiecare 1.000 de bilete, ca intrarea să dureze sub două ore.',
   'Un scaner la fiecare 1.000 de bilete, împărțite pe intrări, plus rezerve pentru vârful de seară.'),
  ('gate_sync', 'ziua', 110, array['small', 'medium', 'large'], 'ops', 'gate', 'poarta',
   'Telefoanele de poartă sincronizate',
   'Scannerul merge și fără internet, dacă a descărcat lista de bilete înainte.',
   'Fiecare telefon de poartă descarcă lista de bilete înainte de deschidere: scanează și fără semnal.',
   'Toate telefoanele, pe toate intrările, sincronizate înainte de deschidere; semnalul cade când vin zeci de mii de oameni.'),
  ('day_of', 'ziua', 120, array['medium', 'large'], 'ops', null, 'poarta',
   'Ziua evenimentului: intrarea și incidentele',
   null,
   'Urmărești intrările în timp real și muți oameni unde e coadă.',
   'Urmărești fiecare intrare în timp real, muți scanerele unde e coadă și notezi incidentele.'),
  ('payouts', 'dupa', 130, array['small', 'medium', 'large'], 'finance', 'manager', 'bani',
   'Raportul final și banii vânzătorilor',
   'După eveniment verifici încasările; banii din revânzare pleacă la vânzători.',
   'După eveniment închizi cifrele: încasări, comisionul tău din revânzare, plățile către vânzători.',
   'După eveniment închizi cifrele pe zone și tipuri, iar plățile către vânzători pleacă în câteva zile.')
$$;

-- what the data already says about a step (so the plan ticks itself where it can) and a short progress line
create or replace function public._plan_auto(e public.events, p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare n int; cap int; need int; nm text; cfg jsonb;
begin
  case p_key
  when 'concept' then
    return jsonb_build_object('done', length(coalesce(e.description, '')) >= 40);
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
  when 'bots' then
    cfg := public._bot_cfg();
    return jsonb_build_object('done', false, 'progress', case when (cfg->>'strict')::boolean then 'mod strict pornit' else 'mod normal' end);
  when 'publish' then
    return jsonb_build_object('done', e.golive_at <= now(), 'progress', case when e.golive_at <= now() then 'în vânzare' else 'start programat' end);
  when 'resale' then
    return jsonb_build_object('done', false, 'progress', case when e.resale_enabled then 'activă, plafon ' || e.resale_cap_pct::int || '%' else 'oprită' end);
  when 'finance' then
    select name into nm from public.staff where role = 'finance' order by created_at limit 1;
    return jsonb_build_object('done', nm is not null, 'progress', coalesce(split_part(nm, ' ·', 1), 'nimeni încă'));
  when 'ops_lead' then
    select st.name into nm from public.staff st join public.event_staff es on es.staff_id = st.id
      where es.event_id = e.id and st.role = 'ops' order by es.created_at limit 1;
    return jsonb_build_object('done', nm is not null, 'progress', coalesce(split_part(nm, ' ·', 1), 'nimeni încă'));
  when 'gate_team' then
    need := public._gate_needed(e);
    select count(*) into n from public.staff st join public.event_staff es on es.staff_id = st.id
      where es.event_id = e.id and st.role = 'gate';
    return jsonb_build_object('done', n >= need, 'progress', n || ' din ' || need || ' recomandați', 'have', n, 'need', need);
  else
    return jsonb_build_object('done', false);
  end case;
end $$;

-- the event's plan as the console shows it: definition + what the data says + what people ticked
create or replace function public._plan(e public.events)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by (x->>'sort')::int), '[]'::jsonb) from (
    select jsonb_build_object(
      'key', d.key, 'phase', d.phase, 'sort', d.sort, 'section', d.section, 'title', d.title,
      'role', case when public._scale(e) = 'small' then coalesce(d.role_small, d.role) else d.role end,
      'why', case public._scale(e) when 'small' then d.why_small when 'medium' then d.why_medium else d.why_large end,
      'auto', coalesce((a.j->>'done')::boolean, false),
      'done', coalesce((a.j->>'done')::boolean, false) or coalesce(t.done, false),
      'progress', a.j->>'progress', 'have', a.j->'have', 'need', a.j->'need',
      'done_by', t.done_by, 'done_at', t.done_at,
      'assignee', t.assignee, 'assignee_name', (select name from public.staff where id = t.assignee)) as x
    from public._plan_def() d
    cross join lateral (select public._plan_auto(e, d.key) as j) a
    left join public.event_tasks t on t.event_id = e.id and t.key = d.key
    where public._scale(e) = any (d.scales)) p
$$;

-- what the member can do on this event, section by section
create or replace function public._event_can(s public.staff, e public.events)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'run', public._runs_event(s, e.id),
    'assistant', public._runs_event(s, e.id),
    'tickets', public._runs_event(s, e.id) or s.role = 'finance',
    'sale', public._runs_event(s, e.id),
    'resale', public._runs_event(s, e.id) or s.role = 'finance',
    'team', s.role in ('owner', 'manager', 'finance', 'ops'),
    'team_edit', public._runs_event(s, e.id) or (s.role = 'ops' and public._sees_event(s, e.id)),
    'gate', s.role in ('owner', 'manager', 'ops', 'gate'),
    'money', s.role in ('owner', 'finance') or public._runs_event(s, e.id))
$$;

-- ================================================================ console: home ("Ce urmează"), one event's workspace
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
    'can', jsonb_build_object('create', s.role in ('owner', 'manager'), 'bots', s.role in ('owner', 'manager'),
      'audit', s.role in ('owner', 'manager', 'finance'), 'team', s.role <> 'gate'),
    'events', (select coalesce(jsonb_agg(x order by x->>'status' = 'past', x->>'starts_at'), '[]'::jsonb) from (
      select jsonb_build_object('slug', e.slug, 'name', e.name, 'venue', e.venue, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
        'accent', e.accent, 'kind', e.kind, 'scale', public._scale(e), 'status', public._event_status(e),
        'capacity', public._event_capacity(e.id),
        'sold', (select coalesce(sum(sold), 0) from public.ticket_types t where t.event_id = e.id and not t.addon),
        'revenue', case when s.role in ('owner', 'finance') or public._runs_event(s, e.id)
                        then (select coalesce(sum(total), 0) from public.orders o where o.event_id = e.id) end,
        'checked_in', (select count(*) from public.tickets k where k.event_id = e.id and k.status = 'checked_in'),
        'run', public._runs_event(s, e.id),
        'plan', pl.plan,
        'team', (select jsonb_build_object(
            'manager', count(*) filter (where st.role = 'manager'), 'ops', count(*) filter (where st.role = 'ops'),
            'gate', count(*) filter (where st.role = 'gate'))
          from public.event_staff es join public.staff st on st.id = es.staff_id where es.event_id = e.id)) as x
      from public.events e
      cross join lateral (select public._plan(e) as plan) pl
      where not e.is_loadtest and public._sees_event(s, e.id)) ev));
end $$;

create or replace function public.console_event(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; can jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  perform public._settle_due();
  can := public._event_can(s, e);
  return jsonb_build_object('ok', true, 'server_now', now(),
    'me', jsonb_build_object('id', s.id, 'name', s.name, 'role', s.role, 'title', s.title),
    'can', can,
    'event', jsonb_build_object('slug', e.slug, 'name', e.name, 'subtitle', e.subtitle, 'venue', e.venue, 'kind', e.kind, 'accent', e.accent,
      'starts_at', e.starts_at, 'ends_at', e.ends_at, 'golive_at', e.golive_at, 'scale', public._scale(e), 'scale_set', e.scale,
      'scale_auto', case when e.registration_required or public._event_capacity(e.id) >= 20000 then 'large'
                         when public._event_capacity(e.id) >= 1000 then 'medium' else 'small' end,
      'status', public._event_status(e), 'max_per_person', e.max_per_person, 'description', e.description,
      'requires_account', e.requires_account, 'registration_required', e.registration_required, 'invite_budget', e.invite_budget,
      'draw_every_minutes', e.draw_every_minutes, 'last_draw_at', e.last_draw_at,
      'resale_enabled', e.resale_enabled, 'resale_cap_pct', e.resale_cap_pct, 'fee_org_pct', e.fee_org_pct, 'fee_platform_pct', e.fee_platform_pct,
      'created_by', e.created_by, 'capacity', public._event_capacity(e.id), 'gate_needed', public._gate_needed(e)),
    'types', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'description', t.description, 'price', t.price,
        'capacity', t.capacity, 'sold', t.sold, 'held', t.held, 'addon', t.addon) order by t.sort, t.price), '[]'::jsonb)
      from public.ticket_types t where t.event_id = e.id),
    'sales', jsonb_build_object(
      'sold', (select coalesce(sum(sold), 0) from public.ticket_types t where t.event_id = e.id and not t.addon),
      'orders', (select count(*) from public.orders o where o.event_id = e.id),
      'revenue', case when (can->>'money')::boolean then (select coalesce(sum(total), 0) from public.orders o where o.event_id = e.id) end,
      'in_queue', (select count(*) from public.queue_entries q where q.event_id = e.id),
      'checked_in', (select count(*) from public.tickets k where k.event_id = e.id and k.status = 'checked_in'),
      'tickets_issued', (select count(*) from public.tickets k where k.event_id = e.id),
      'bots_blocked', (select count(*) from public.bot_blocks b where b.event_id = e.id),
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
    'plan', public._plan(e),
    'team', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role, 'title', st.title,
        'reports_to', (select name from public.staff b where b.id = st.reports_to), 'assigned', es.staff_id is not null,
        'pin', case when s.role = 'owner' and st.role <> 'owner' then st.pin
                    when public._runs_event(s, e.id) and st.role in ('ops', 'gate') then st.pin
                    when s.role = 'ops' and st.role = 'gate' and st.reports_to = s.id then st.pin end)
        order by array_position(array['owner', 'manager', 'finance', 'ops', 'gate'], st.role), st.created_at), '[]'::jsonb)
      from public.staff st left join public.event_staff es on es.staff_id = st.id and es.event_id = e.id
      where st.role in ('owner', 'finance') or es.staff_id is not null),
    -- people who could be added to this event (already in the team, not on it yet), for whoever may add them
    'bench', case when (can->>'team_edit')::boolean then (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role, 'title', st.title)
        order by st.role, st.name), '[]'::jsonb)
      from public.staff st where st.role in ('manager', 'ops', 'gate')
        and not exists (select 1 from public.event_staff es where es.event_id = e.id and es.staff_id = st.id)
        and (s.role = 'owner' or (s.role = 'manager' and st.role in ('ops', 'gate')) or (s.role = 'ops' and st.role = 'gate' and st.reports_to = s.id))) end);
end $$;

-- tick a step, untick it, or give it to someone (whoever runs the event; or the step's own role)
create or replace function public.console_task(p_session text, p_slug text, p_key text, p_done boolean, p_assignee uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; d record; r text; nm text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  select * into d from public._plan_def() x where x.key = p_key and public._scale(e) = any (x.scales);
  if not found then return public._err('bad_request'); end if;
  r := case when public._scale(e) = 'small' then coalesce(d.role_small, d.role) else d.role end;
  if not (public._runs_event(s, e.id) or s.role = r or s.role = 'owner') then
    perform public._audit(s.name, s.role, 'Încercare bifare pas', e.name || ': ' || d.title, 'denied');
    return public._err('permission_denied');
  end if;
  if p_assignee is not null then
    if not public._runs_event(s, e.id) then return public._err('permission_denied'); end if;
    select name into nm from public.staff st where st.id = p_assignee
      and (st.role in ('owner', 'finance') or exists (select 1 from public.event_staff es where es.event_id = e.id and es.staff_id = st.id));
    if nm is null then return public._err('bad_request'); end if;
  end if;
  insert into public.event_tasks as et (event_id, key, done, done_by, done_at, assignee, updated_at)
  values (e.id, p_key, coalesce(p_done, false), case when p_done then s.name end, case when p_done then now() end, p_assignee, now())
  on conflict (event_id, key) do update set
    done = coalesce(p_done, et.done),
    done_by = case when p_done is null then et.done_by when p_done then s.name end,
    done_at = case when p_done is null then et.done_at when p_done then now() end,
    assignee = coalesce(p_assignee, et.assignee),
    updated_at = now();
  perform public._audit(s.name, s.role, case when p_assignee is not null then 'Pas încredințat' when p_done then 'Pas bifat' else 'Pas debifat' end,
    e.name || ': ' || d.title || coalesce(' → ' || nm, ''), 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- the event's size: decides which steps the plan has (owner or the event's manager)
create or replace function public.console_scale(p_session text, p_slug text, p_scale text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._runs_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare schimbare mărime eveniment', e.name, 'denied');
    return public._err('permission_denied');
  end if;
  if p_scale is not null and p_scale not in ('small', 'medium', 'large') then return public._err('bad_request'); end if;
  update public.events set scale = p_scale where id = e.id;
  perform public._audit(s.name, s.role, 'Mărime eveniment', e.name || ': ' || coalesce(p_scale, 'automat'), 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- how fans buy: account required, registration + draw (owner or the event's manager)
create or replace function public.console_sale_settings(p_session text, p_slug text, p_requires_account boolean, p_registration boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; reg boolean; acct boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._runs_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare modificare reguli de vânzare', e.name, 'denied');
    return public._err('permission_denied');
  end if;
  reg := coalesce(p_registration, e.registration_required);
  acct := coalesce(p_requires_account, e.requires_account) or reg;   -- a draw needs accounts: one person, one entry
  update public.events set requires_account = acct, registration_required = reg,
    invite_budget = case when reg then coalesce(e.invite_budget, public._event_capacity(e.id)) else e.invite_budget end
  where id = e.id;
  perform public._audit(s.name, s.role, 'Reguli de vânzare', e.name || ': ' || case when reg then 'cont + înscriere + tragere la sorți'
    when acct then 'cont obligatoriu' else 'fără cont' end, 'allowed');
  return jsonb_build_object('ok', true, 'requires_account', acct, 'registration_required', reg);
end $$;

-- ================================================================ the team: invite with a place in the hierarchy, assign to events
-- owner → manager, finance, ops, gate · manager → ops, gate (on events they run) · ops → gate (on their events)
create or replace function public.console_member_invite(p_session text, p_name text, p_role text, p_slugs text[], p_title text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; newpin text; tries int := 0; sid uuid; sl text; e public.events; allowed boolean; n_ev int := 0;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  allowed := (s.role = 'owner' and p_role in ('manager', 'finance', 'ops', 'gate'))
          or (s.role = 'manager' and p_role in ('ops', 'gate'))
          or (s.role = 'ops' and p_role = 'gate');
  if not allowed then
    perform public._audit(s.name, s.role, 'Încercare invitare membru', coalesce(p_name, '') || ' ca ' || public._role_ro(coalesce(p_role, '')), 'denied');
    return public._err('permission_denied');
  end if;
  if length(trim(coalesce(p_name, ''))) < 2 then return public._err('name_required'); end if;
  if (select count(*) from public.staff) >= 200 then return public._err('team_full'); end if;
  -- event-scoped roles need at least one event the inviter may staff
  if p_role in ('manager', 'ops', 'gate') then
    if coalesce(array_length(p_slugs, 1), 0) = 0 then return public._err('event_required'); end if;
    foreach sl in array p_slugs loop
      select * into e from public.events where slug = sl;
      if not found then return public._err('event_not_found'); end if;
      if not (s.role = 'owner' or (s.role = 'manager' and public._runs_event(s, e.id)) or (s.role = 'ops' and public._sees_event(s, e.id))) then
        perform public._audit(s.name, s.role, 'Încercare invitare membru', trim(p_name) || ' la ' || e.name, 'denied');
        return public._err('permission_denied');
      end if;
    end loop;
  end if;
  loop
    newpin := lpad((floor(random() * 900000) + 100000)::int::text, 6, '0');
    exit when not exists (select 1 from public.staff where pin = newpin) or tries > 20;
    tries := tries + 1;
  end loop;
  insert into public.staff(name, role, pin, invited_by, title, reports_to)
    values (trim(p_name), p_role, newpin, s.name, nullif(trim(coalesce(p_title, '')), ''), s.id) returning id into sid;
  if p_role in ('manager', 'ops', 'gate') then
    insert into public.event_staff(event_id, staff_id, added_by)
      select ev.id, sid, s.name from public.events ev where ev.slug = any (p_slugs) on conflict do nothing;
    get diagnostics n_ev = row_count;
  end if;
  perform public._audit(s.name, s.role, 'Membru invitat', trim(p_name) || ' ca ' || public._role_ro(p_role)
    || case when n_ev > 0 then ' · ' || n_ev || (case when n_ev = 1 then ' eveniment' else ' evenimente' end) else '' end, 'allowed');
  return jsonb_build_object('ok', true, 'pin', newpin, 'id', sid);
end $$;

-- put an existing member on an event or take them off it
create or replace function public.console_member_assign(p_session text, p_staff uuid, p_slug text, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; m public.staff; e public.events; allowed boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into m from public.staff where id = p_staff;
  select * into e from public.events where slug = p_slug;
  if m.id is null or e.id is null then return public._err('bad_request'); end if;
  allowed := m.role in ('manager', 'ops', 'gate') and (s.role = 'owner'
    or (s.role = 'manager' and m.role in ('ops', 'gate') and public._runs_event(s, e.id))
    or (s.role = 'ops' and m.role = 'gate' and m.reports_to = s.id and public._sees_event(s, e.id)));
  if not allowed then
    perform public._audit(s.name, s.role, 'Încercare repartizare membru', m.name || ' · ' || e.name, 'denied');
    return public._err('permission_denied');
  end if;
  if p_on then
    insert into public.event_staff(event_id, staff_id, added_by) values (e.id, m.id, s.name) on conflict do nothing;
  else
    delete from public.event_staff where event_id = e.id and staff_id = m.id;
  end if;
  perform public._audit(s.name, s.role, case when p_on then 'Membru repartizat' else 'Membru retras' end, m.name || ' · ' || e.name, 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- the whole team as a hierarchy (each member sees their part of it)
create or replace function public.console_team(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  return jsonb_build_object('ok', true, 'me', jsonb_build_object('id', s.id, 'role', s.role),
    'team', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', st.id, 'name', st.name, 'role', st.role, 'title', st.title, 'invited_by', st.invited_by, 'created_at', st.created_at,
      'reports_to', st.reports_to,
      'events', (select coalesce(jsonb_agg(jsonb_build_object('slug', e.slug, 'name', e.name) order by e.starts_at), '[]'::jsonb)
                 from public.event_staff es join public.events e on e.id = es.event_id where es.staff_id = st.id),
      'pin', case when s.role = 'owner' and st.role <> 'owner' then st.pin
                  when s.role = 'manager' and st.role in ('ops', 'gate') then st.pin
                  when s.role = 'ops' and st.role = 'gate' and st.reports_to = s.id then st.pin else '••••' end
    ) order by array_position(array['owner', 'manager', 'finance', 'ops', 'gate'], st.role), st.created_at), '[]'::jsonb)
    from public.staff st
    where s.role in ('owner', 'finance') or st.id = s.id or st.role = 'owner' or st.id = s.reports_to
       or exists (select 1 from public.event_staff a join public.event_staff b on a.event_id = b.event_id
                  where a.staff_id = s.id and b.staff_id = st.id)));
end $$;

-- ================================================================ the AI planner's context (edge function only, service role)
create or replace function public.agent_context(p_session text, p_slug text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; n int; e public.events; ctx jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role not in ('owner', 'manager') then
    perform public._audit(s.name, s.role, 'Încercare folosire agent AI', null, 'denied');
    return public._err('permission_denied');
  end if;
  if p_slug is not null then
    select * into e from public.events where slug = p_slug;
    if not found or not public._runs_event(s, e.id) then return public._err('event_not_found'); end if;
    ctx := public.console_event(p_session, p_slug);
  end if;
  select count(*) into n from public.agent_usage where at > now() - interval '1 day';
  if n >= 400 then return public._err('daily_limit'); end if;
  insert into public.agent_usage(staff_id) values (s.id);
  return jsonb_build_object('ok', true, 'name', s.name, 'role', s.role, 'event', ctx,
    'events', (select coalesce(jsonb_agg(jsonb_build_object('name', ev.name, 'scale', public._scale(ev), 'status', public._event_status(ev),
        'capacity', public._event_capacity(ev.id), 'starts_at', ev.starts_at) order by ev.starts_at), '[]'::jsonb)
      from public.events ev where not ev.is_loadtest and public._sees_event(s, ev.id)));
end $$;

-- ================================================================ existing console functions, now scoped to the member's events
create or replace function public.console_overview(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  perform public._settle_due();
  return jsonb_build_object('ok', true, 'me', jsonb_build_object('name', s.name, 'role', s.role), 'server_now', now(),
    'events', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'slug', e.slug, 'name', e.name, 'venue', e.venue, 'starts_at', e.starts_at, 'golive_at', e.golive_at,
      'is_loadtest', e.is_loadtest, 'created_by', e.created_by, 'admit_per_sec', e.admit_per_sec, 'scale', public._scale(e),
      'types', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'price', t.price,
                  'capacity', t.capacity, 'sold', t.sold, 'held', t.held) order by t.sort, t.price), '[]'::jsonb)
                from public.ticket_types t where t.event_id = e.id),
      'revenue', (select coalesce(sum(total), 0) from public.orders o where o.event_id = e.id),
      'orders', (select count(*) from public.orders o where o.event_id = e.id),
      'in_queue', (select count(*) from public.queue_entries q where q.event_id = e.id),
      'checked_in', (select count(*) from public.tickets tk where tk.event_id = e.id and tk.status = 'checked_in'),
      'resale_open', (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'open'),
      'resale_sold', (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'sold'),
      'resale_fees_platform', (select coalesce(sum(fee_platform), 0) from public.resale_listings l where l.event_id = e.id and l.status = 'sold'),
      'resale_fees_org', (select coalesce(sum(fee_org), 0) from public.resale_listings l where l.event_id = e.id and l.status = 'sold'),
      'bots_blocked', (select count(*) from public.bot_blocks b where b.event_id = e.id)
    ) order by e.is_loadtest, e.created_at desc), '[]'::jsonb) from public.events e where public._sees_event(s, e.id)));
end $$;

create or replace function public.console_update_price(p_session text, p_type uuid, p_price int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.ticket_types;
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
  update public.ticket_types set price = p_price where id = p_type;
  perform public._audit(s.name, s.role, 'Modificare preț', t.name || ': ' || t.price || ' € → ' || p_price || ' €', 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- The AI agent drafts; a human who may run events publishes. The publisher runs the new event; the draft's scale,
-- sale rules and resale cap come along.
create or replace function public.console_publish_event(p_session text, p_draft jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; eid uuid; slug text; t jsonb; i int := 0; n int; sc text; strat text; cap_pct int; total int := 0;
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
  sc := case when p_draft->>'scale' in ('small', 'medium', 'large') then p_draft->>'scale' end;
  strat := p_draft->>'onsale';
  cap_pct := greatest(100, least(coalesce((p_draft->>'resale_cap_pct')::int, 150), 150));
  slug := trim(both '-' from regexp_replace(lower(p_draft->>'name'), '[^a-z0-9]+', '-', 'g'));
  slug := left(slug, 40) || '-' || substr(encode(extensions.gen_random_bytes(3), 'hex'), 1, 4);
  insert into public.events(slug, name, subtitle, venue, starts_at, description, golive_at, admit_per_sec, admit_burst,
                            max_per_person, created_by, scale, requires_account, registration_required, resale_cap_pct)
  values (slug, left(p_draft->>'name', 80), left(p_draft->>'subtitle', 120), left(p_draft->>'venue', 120),
          nullif(p_draft->>'starts_at', '')::timestamptz, left(p_draft->>'description', 1200),
          now() + make_interval(secs => greatest(0, least(coalesce((p_draft->>'golive_in_seconds')::int, 0), 86400))),
          3, 5, greatest(1, least(coalesce((p_draft->>'max_per_person')::int, 4), 10)), s.name,
          sc, coalesce(strat = 'registration', false), coalesce(strat = 'registration', false), cap_pct)
  returning id into eid;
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
  perform public._audit(s.name, s.role, 'Eveniment publicat', p_draft->>'name', 'allowed');
  return jsonb_build_object('ok', true, 'slug', slug);
end $$;

create or replace function public.console_audit(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role in ('gate', 'ops') then
    perform public._audit(s.name, s.role, 'Încercare acces jurnal de audit', null, 'denied');
    return public._err('permission_denied');
  end if;
  return jsonb_build_object('ok', true, 'rows', (select coalesce(jsonb_agg(to_jsonb(a) order by a.id desc), '[]'::jsonb)
    from (select * from public.audit_log order by id desc limit 80) a));
end $$;

create or replace function public.console_resale(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role in ('gate', 'ops') then
    perform public._audit(s.name, s.role, 'Încercare acces revânzare', null, 'denied');
    return public._err('permission_denied');
  end if;
  perform public._settle_due();
  return jsonb_build_object('ok', true, 'events', (select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) from (
    select jsonb_build_object('slug', e.slug, 'name', e.name, 'enabled', e.resale_enabled, 'cap_pct', e.resale_cap_pct,
      'fee_org_pct', e.fee_org_pct, 'fee_platform_pct', e.fee_platform_pct, 'can_edit', public._runs_event(s, e.id),
      'trades', (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'sold' and l.price is not null),
      'volume', (select coalesce(sum(final_price), 0) from public.resale_listings l where l.event_id = e.id and l.status = 'sold' and l.price is not null),
      'fees_org', (select coalesce(sum(fee_org), 0) from public.resale_listings l where l.event_id = e.id and l.status = 'sold' and l.price is not null),
      'fees_platform', (select coalesce(sum(fee_platform), 0) from public.resale_listings l where l.event_id = e.id and l.status = 'sold' and l.price is not null),
      'listed', (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'open' and l.price is not null),
      'waiting', (select coalesce(sum(qty - filled), 0) from public.resale_orders o where o.event_id = e.id and o.status = 'open'),
      'types', (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'official', public._resale_ref(t.id), 'cap', public._resale_cap(t.id),
          'cheapest', (select min(price) from public.resale_listings l where l.ticket_type_id = t.id and l.status = 'open'),
          'best_bid', (select max(max_price) from public.resale_orders o where o.ticket_type_id = t.id and o.status = 'open'),
          'last', (select final_price from public.resale_listings l where l.ticket_type_id = t.id and l.status = 'sold' and l.price is not null order by closed_at desc limit 1),
          'listed', (select count(*) from public.resale_listings l where l.ticket_type_id = t.id and l.status = 'open' and l.price is not null),
          'waiting', (select coalesce(sum(qty - filled), 0) from public.resale_orders o where o.ticket_type_id = t.id and o.status = 'open'))
          order by t.sort), '[]'::jsonb) from public.ticket_types t where t.event_id = e.id)) as x
    from public.events e where not e.is_loadtest and public._sees_event(s, e.id)) ev));
end $$;

create or replace function public.console_resale_settings(p_session text, p_slug text, p_enabled boolean, p_cap_pct int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; nl int := 0; no int := 0;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  if not public._runs_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare modificare revânzare', e.name, 'denied');
    return public._err('permission_denied');
  end if;
  if p_cap_pct is null or p_cap_pct < 100 or p_cap_pct > 150 then return public._err('bad_request'); end if;
  update public.events set resale_enabled = coalesce(p_enabled, true), resale_cap_pct = p_cap_pct where id = e.id;
  -- listings and buy orders above the new cap (or all of them, when resale is switched off) are withdrawn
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

create or replace function public.console_registrations(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role in ('gate', 'ops') then
    perform public._audit(s.name, s.role, 'Încercare acces înscrieri', null, 'denied');
    return public._err('permission_denied');
  end if;
  return jsonb_build_object('ok', true, 'server_now', now(), 'events', (select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) from (
    select jsonb_build_object('slug', e.slug, 'name', e.name, 'budget', e.invite_budget, 'every', e.draw_every_minutes,
      'last_draw_at', e.last_draw_at, 'next_draw_at', coalesce(e.last_draw_at, now()) + make_interval(mins => e.draw_every_minutes),
      'can_edit', public._runs_event(s, e.id),
      'registered', (select count(*) from public.event_registrations r where r.event_id = e.id),
      'waiting', (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'registered' and r.risk < 60),
      'invited', (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'invited'),
      'not_selected', (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'not_selected'),
      'flagged', (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'registered' and r.risk >= 60),
      'flags', (select coalesce(jsonb_agg(jsonb_build_object('flag', f, 'n', n) order by n desc), '[]'::jsonb) from (
         select f, count(*) as n from public.event_registrations r, unnest(r.flags) f where r.event_id = e.id group by f) ff)) as x
    from public.events e where e.registration_required and public._sees_event(s, e.id)) t));
end $$;

create or replace function public.console_registration_draw(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; n int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  if not public._runs_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare tragere la sorți invitații', e.name, 'denied');
    return public._err('permission_denied');
  end if;
  n := public._registration_draw(e.id, true);
  perform public._audit(s.name, s.role, 'Tragere la sorți invitații', e.name || ': ' || n || ' invitații noi', 'allowed');
  return jsonb_build_object('ok', true, 'invited', n);
end $$;

create or replace function public.console_registration_settings(p_session text, p_slug text, p_budget int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  if not public._runs_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare modificare număr invitații', e.name, 'denied');
    return public._err('permission_denied');
  end if;
  if p_budget is null or p_budget < 0 or p_budget > 1000000 then return public._err('bad_request'); end if;
  update public.events set invite_budget = p_budget where id = e.id;
  perform public._audit(s.name, s.role, 'Număr invitații modificat', e.name || ': ' || coalesce(e.invite_budget::text, '—') || ' → ' || p_budget, 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- the gate: only events the member works on (owner: all; finance: none)
create or replace function public.gate_manifest(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'finance' then
    perform public._audit(s.name, s.role, 'Încercare acces scanner poartă', p_slug, 'denied');
    return public._err('permission_denied');
  end if;
  perform public._settle_due();
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  if not public._sees_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare acces scanner la alt eveniment', e.name, 'denied');
    return public._err('permission_denied');
  end if;
  return jsonb_build_object('ok', true, 'server_now', now(),
    'event', jsonb_build_object('slug', e.slug, 'name', e.name, 'venue', e.venue),
    'tickets', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', tk.id, 'v', tk.version, 'seed', tk.seed, 'holder', tk.holder_name, 'dob', tk.holder_dob, 'serial', tk.serial,
      'type', tt.name, 'in', tk.status = 'checked_in')), '[]'::jsonb)
      from public.tickets tk join public.ticket_types tt on tt.id = tk.ticket_type_id where tk.event_id = e.id));
end $$;

create or replace function public.gate_sync(p_session text, p_scans jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; sc jsonb; tk public.tickets; res jsonb := '[]'::jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'finance' then return public._err('permission_denied'); end if;
  for sc in select * from jsonb_array_elements(coalesce(p_scans, '[]'::jsonb)) loop
    select * into tk from public.tickets where id = (sc->>'id')::uuid for update;
    if not found then
      res := res || jsonb_build_array(jsonb_build_object('id', sc->>'id', 'result', 'unknown'));
    elsif not public._sees_event(s, tk.event_id) then
      res := res || jsonb_build_array(jsonb_build_object('id', tk.id, 'result', 'unknown'));
    elsif tk.version <> (sc->>'v')::int then
      res := res || jsonb_build_array(jsonb_build_object('id', tk.id, 'result', 'stale_version'));
    elsif tk.status = 'checked_in' then
      res := res || jsonb_build_array(jsonb_build_object('id', tk.id, 'result', 'already_in', 'at', tk.checked_in_at));
    else
      update public.tickets set status = 'checked_in', checked_in_at = coalesce((sc->>'at')::timestamptz, now()) where id = tk.id;
      -- a listed ticket that gets used at the gate is pulled from resale
      update public.resale_listings set status = 'cancelled', closed_at = now() where ticket_id = tk.id and status = 'open';
      res := res || jsonb_build_array(jsonb_build_object('id', tk.id, 'result', 'ok'));
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'results', res);
end $$;

-- ================================================================ the existing team gets its place
-- managers and gate staff worked on every event until now: they keep exactly that
insert into public.event_staff(event_id, staff_id, added_by)
select e.id, st.id, 'migrare' from public.events e cross join public.staff st
where st.role in ('manager', 'gate') and e.listed and not e.is_loadtest
  and not exists (select 1 from public.event_staff es where es.staff_id = st.id)   -- only people not placed yet (first run)
on conflict do nothing;
update public.staff set reports_to = (select id from public.staff o where o.role = 'owner' order by created_at limit 1)
where role in ('manager', 'finance') and reports_to is null;
update public.staff set reports_to = (select id from public.staff m where m.role = 'manager' order by created_at limit 1)
where role = 'gate' and reports_to is null;

-- a demo access coordinator (PIN in the demo guide) with gate staff under them, so the hierarchy can be seen and tried
insert into public.staff(name, role, pin, invited_by, title, reports_to)
select 'Radu · Coordonator acces', 'ops', '202604', 'Andreea · Manager eveniment', 'Intrările Beach, Please! și Sunset',
       (select id from public.staff m where m.role = 'manager' order by created_at limit 1)
where not exists (select 1 from public.staff where pin = '202604');
insert into public.event_staff(event_id, staff_id, added_by)
select e.id, st.id, 'migrare' from public.events e, public.staff st
where st.pin = '202604' and e.slug in ('beach-please-2027', 'sunset-session')
on conflict do nothing;
insert into public.staff(name, role, pin, invited_by, title, reports_to)
select x.name, 'gate', lpad((floor(random() * 900000) + 100000)::int::text, 6, '0'), 'Radu · Coordonator acces', x.title,
       (select id from public.staff where pin = '202604')
from (values ('Elena · Poartă', 'Poarta Nord'), ('Paul · Poartă', 'Poarta Sud'), ('Vlad · Poartă', 'Intrarea VIP')) as x(name, title)
where not exists (select 1 from public.staff st where st.name = x.name and st.role = 'gate')
on conflict (pin) do nothing;
insert into public.event_staff(event_id, staff_id, added_by)
select e.id, st.id, 'migrare' from public.events e, public.staff st
where st.role = 'gate' and st.reports_to = (select id from public.staff where pin = '202604')
  and e.slug in (case st.title when 'Intrarea VIP' then 'sunset-session' else 'beach-please-2027' end)
on conflict do nothing;

-- ================================================================ permissions (same lists as 009, plus the new console functions)
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.public_home(), public.public_event(text), public.queue_status(text, text), public.release_hold(text, uuid),
  public.resale_book(text, text, text), public.resale_offer(text, uuid, int), public.resale_reprice(text, uuid, int),
  public.resale_withdraw(text, uuid), public.resale_order_cancel(text, uuid, text), public.my_tickets(text),
  public.staff_login(text), public.console_overview(text), public.console_update_price(text, uuid, int),
  public.console_audit(text), public.console_team(text), public.console_invite(text, text, text),
  public.console_publish_event(text, jsonb), public.gate_manifest(text, text), public.gate_sync(text, jsonb),
  public.console_bot_stats(text), public.console_bot_settings(text, jsonb),
  public.console_registrations(text), public.console_registration_draw(text, text), public.console_registration_settings(text, text, int),
  public.console_resale(text), public.console_resale_settings(text, text, boolean, int),
  public.registration_status(text, text), public.account_me(text), public.account_logout(text),
  public.inventory_audit(text), public.loadtest_report(text, jsonb), public.loadtest_results(), public.loadtest_reset(text),
  public.botlab_report(text, jsonb), public.botlab_results(),
  public.demo_info(), public.console_demo(text, boolean),
  public.console_home(text), public.console_event(text, text), public.console_task(text, text, text, boolean, uuid),
  public.console_scale(text, text, text), public.console_sale_settings(text, text, boolean, boolean),
  public.console_member_invite(text, text, text, text[], text), public.console_member_assign(text, uuid, text, boolean)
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
  public.fd_resale_order(text, uuid, int, int, text, text, text, boolean, text, text, text, text)
to service_role;

notify pgrst, 'reload schema';
