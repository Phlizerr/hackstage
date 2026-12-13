-- New Horizon · 012: the event's size is chosen once, when the event is created, and each size brings its own setup, plan
-- and team. A 250-seat night needs a manager who does everything and one or two people at the door; a festival needs a lead
-- manager with area managers, a finance person, a coordinator for every group of entrances and scanners with reserves.
-- Bot protection is part of the ticketing platform: always on, the same for every event, with no settings or plan step for
-- organizers (the platform keeps its defaults; only operators can touch them, from the database).
-- Safe to re-run. No table holding data is dropped or truncated.

-- ================================================================ the size is fixed
-- events created before keep the size they have today, stored, so it no longer follows capacity changes
update public.events e set scale = public._scale(e) where e.scale is null;

-- ================================================================ what each size sets up and who it needs
create or replace function public._size_def(p_scale text)
returns jsonb language sql immutable as $$
  select case p_scale
    when 'small' then jsonb_build_object('scale', 'small', 'label', 'Mic', 'range', 'sub 1.000 de locuri',
      'onsale', 'direct', 'resale_cap_pct', 100, 'max_per_person', 6,
      'setup', 'Vânzare directă, fără cont; revânzare la prețul oficial; un manager care face tot și unul–doi oameni la ușă.')
    when 'medium' then jsonb_build_object('scale', 'medium', 'label', 'Mediu', 'range', '1.000–20.000 de locuri',
      'onsale', 'direct', 'resale_cap_pct', 120, 'max_per_person', 4,
      'setup', 'Coadă la start cu ordinea trasă la sorți; revânzare plafonată la 120%; manager, responsabil financiar, coordonator al accesului și un scaner la 1.000 de bilete.')
    else jsonb_build_object('scale', 'large', 'label', 'Mare', 'range', 'peste 20.000 sau cerere mare',
      'onsale', 'registration', 'resale_cap_pct', 120, 'max_per_person', 4,
      'setup', 'Cont verificat, înscriere și tragere la sorți; revânzare plafonată la 120%; manager principal și manageri de zonă, responsabil financiar, un coordonator la fiecare grup de intrări și scanere cu rezerve.') end
$$;

-- people at the gate: one or two at a small door; one scanner per 1.000 tickets; at a festival 10% more for the evening peak
create or replace function public._gate_needed(e public.events)
returns int language sql stable security definer set search_path = public as $$
  select case public._scale(e)
    when 'small' then least(2, greatest(1, ceil(public._event_capacity(e.id) / 200.0)::int))
    when 'medium' then greatest(2, ceil(public._event_capacity(e.id) / 1000.0)::int)
    else greatest(2, ceil(public._event_capacity(e.id) * 1.1 / 1000.0)::int) end
$$;

-- access coordinators: none at a small door (the manager does it), one at a medium event, one per 25.000 tickets at a festival
create or replace function public._ops_needed(e public.events)
returns int language sql stable security definer set search_path = public as $$
  select case public._scale(e) when 'small' then 0 when 'medium' then 1
    else greatest(2, ceil(public._event_capacity(e.id) / 25000.0)::int) end
$$;

-- managers on the event: one, or at a festival the lead manager plus two area managers (camping, VIP, stage…)
create or replace function public._managers_needed(e public.events)
returns int language sql stable security definer set search_path = public as $$
  select case public._scale(e) when 'large' then 3 else 1 end
$$;

-- the team this event's size needs, next to who it has (finance works on every event, so it counts once for all)
create or replace function public._team_plan(e public.events)
returns jsonb language sql stable security definer set search_path = public as $$
  with h as (
    select count(*) filter (where st.role = 'manager') as managers, count(*) filter (where st.role = 'ops') as ops,
           count(*) filter (where st.role = 'gate') as gates
    from public.event_staff es join public.staff st on st.id = es.staff_id where es.event_id = e.id),
  f as (select count(*) as n from public.staff where role = 'finance')
  select case public._scale(e)
    when 'small' then jsonb_build_array(
      jsonb_build_object('role', 'manager', 'label', 'Managerul serii', 'need', 1, 'have', h.managers,
        'why', 'Face tot: biletele, banii și ușa. La o seară mică nu e nevoie de finanțe sau de coordonator.'),
      jsonb_build_object('role', 'gate', 'label', 'Oameni la ușă', 'need', public._gate_needed(e), 'have', h.gates,
        'why', 'Unul–doi oameni ajung la o seară mică.'))
    when 'medium' then jsonb_build_array(
      jsonb_build_object('role', 'manager', 'label', 'Managerul evenimentului', 'need', 1, 'have', h.managers,
        'why', 'Conduce vânzarea, regulile și echipa.'),
      jsonb_build_object('role', 'finance', 'label', 'Responsabil financiar', 'need', 1, 'have', f.n,
        'why', 'Urmărește încasările, comisioanele și banii vânzătorilor.'),
      jsonb_build_object('role', 'ops', 'label', 'Coordonatorul accesului', 'need', 1, 'have', h.ops,
        'why', 'Organizează intrarea și oamenii de la poartă.'),
      jsonb_build_object('role', 'gate', 'label', 'Scanere la poartă', 'need', public._gate_needed(e), 'have', h.gates,
        'why', 'Un scaner la fiecare 1.000 de bilete, ca intrarea să dureze sub două ore.'))
    else jsonb_build_array(
      jsonb_build_object('role', 'manager', 'label', 'Managerul principal și managerii de zonă', 'need', 3, 'have', h.managers,
        'why', 'Managerul principal conduce vânzarea; managerii de zonă (camping, VIP, scenă) răspund fiecare de zona lor.'),
      jsonb_build_object('role', 'finance', 'label', 'Responsabil financiar', 'need', 1, 'have', f.n,
        'why', 'Încasări mari, comisioane și plăți după eveniment: un om dedicat.'),
      jsonb_build_object('role', 'ops', 'label', 'Coordonatori acces, câte unul pe grup de intrări', 'need', public._ops_needed(e), 'have', h.ops,
        'why', 'Un coordonator la fiecare 25.000 de bilete, cu scanerele lui.'),
      jsonb_build_object('role', 'gate', 'label', 'Scanere la poartă, cu rezerve', 'need', public._gate_needed(e), 'have', h.gates,
        'why', 'Un scaner la fiecare 1.000 de bilete, plus 10% pentru vârful de seară.')) end
  from h, f
$$;

-- ================================================================ the plan, per size (no bot step: protection is built in)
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
  ('publish', 'vanzare', 60, array['small', 'medium', 'large'], 'manager', null, 'bilete',
   'Pagina evenimentului și startul vânzării',
   'Pagina e gata, vânzarea pornește când spui tu.',
   'Anunți ora startului din timp, ca fanii să intre în sala de așteptare.',
   'Ora startului, sala de așteptare și invitațiile pleacă în aceeași zi, după un plan anunțat public.'),
  ('resale', 'vanzare', 70, array['small', 'medium', 'large'], 'manager', null, 'revanzare',
   'Regulile de revânzare',
   'La o seară mică revânzarea merge la prețul oficial: cine nu mai poate veni își dă biletul mai departe aici, nu pe grupuri.',
   'Plafonul de 120% ține prețurile corecte; tu primești 5% din fiecare revânzare.',
   'La cerere mare, plafonul de 120% și contul obligatoriu țin speculanții departe; tu primești 5% din fiecare revânzare.'),
  ('finance', 'echipa', 80, array['medium', 'large'], 'owner', null, 'echipa',
   'Responsabilul financiar',
   null,
   'Cineva urmărește încasările, comisioanele și banii vânzătorilor.',
   'Încasări mari, comisioane și plăți după eveniment: un om dedicat, care vede cifrele, nu și setările.'),
  ('area_managers', 'echipa', 85, array['large'], 'owner', null, 'echipa',
   'Managerii de zonă',
   null, null,
   'La un festival, managerul principal are nevoie de manageri pe zone (camping, VIP, scenă), fiecare cu oamenii lui.'),
  ('ops_lead', 'echipa', 90, array['medium', 'large'], 'manager', null, 'echipa',
   'Coordonatorii accesului',
   null,
   'Un om care organizează intrarea și echipa de la poartă.',
   'Un coordonator pentru fiecare grup de intrări (unul la 25.000 de bilete), cu scanerele lui și răspunderea lor în ziua evenimentului.'),
  ('gate_team', 'echipa', 100, array['small', 'medium', 'large'], 'ops', 'manager', 'echipa',
   'Echipa de la intrare',
   'Unul–doi oameni la ușă ajung. Fiecare are PIN-ul lui și vede doar seara ta.',
   'Un scaner la fiecare 1.000 de bilete, ca intrarea să dureze sub două ore.',
   'Un scaner la fiecare 1.000 de bilete, plus 10% rezervă pentru vârful de seară, împărțite pe intrări.'),
  ('gate_sync', 'ziua', 110, array['small', 'medium', 'large'], 'ops', 'gate', 'poarta',
   'Telefoanele de poartă sincronizate',
   'Scannerul merge și fără internet, dacă a descărcat lista de bilete înainte.',
   'Fiecare telefon de poartă descarcă lista de bilete înainte de deschidere: scanează și fără semnal.',
   'Toate telefoanele, pe toate intrările, sincronizate înainte de deschidere; semnalul cade când vin zeci de mii de oameni.'),
  ('day_of', 'ziua', 120, array['medium', 'large'], 'ops', null, 'poarta',
   'Ziua evenimentului: intrarea și incidentele',
   null,
   'Urmărești intrările în timp real și muți oameni unde e coadă.',
   'Urmărești fiecare intrare în timp real, muți scanerele unde e coadă și preiei alertele de la poartă.'),
  ('payouts', 'dupa', 130, array['small', 'medium', 'large'], 'finance', 'manager', 'bani',
   'Raportul final și banii vânzătorilor',
   'După eveniment verifici încasările; banii din revânzare pleacă la vânzători.',
   'După eveniment închizi cifrele: încasări, comisionul tău din revânzare, plățile către vânzători.',
   'După eveniment închizi cifrele pe zone și tipuri, iar plățile către vânzători pleacă în câteva zile.')
$$;

-- what the data already says about a step (so the plan ticks itself where it can) and a short progress line
create or replace function public._plan_auto(e public.events, p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare n int; cap int; need int; nm text; tmpl int;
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
  when 'publish' then
    return jsonb_build_object('done', e.golive_at <= now(), 'progress', case when e.golive_at <= now() then 'în vânzare' else 'start programat' end);
  when 'resale' then
    -- set up when the event was created; done while it stays within what this size calls for
    tmpl := (public._size_def(public._scale(e))->>'resale_cap_pct')::int;
    return jsonb_build_object('done', e.resale_enabled and e.resale_cap_pct <= tmpl,
      'progress', case when not e.resale_enabled then 'oprită'
                       else 'activă, plafon ' || e.resale_cap_pct::int || '%' || case when e.resale_cap_pct > tmpl then ' (pentru această mărime: ' || tmpl || '%)' else '' end end);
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

-- ================================================================ one event's workspace: its size, setup and team needs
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
      'starts_at', e.starts_at, 'ends_at', e.ends_at, 'golive_at', e.golive_at, 'scale', public._scale(e),
      'status', public._event_status(e), 'max_per_person', e.max_per_person, 'description', e.description,
      'requires_account', e.requires_account, 'registration_required', e.registration_required, 'invite_budget', e.invite_budget,
      'draw_every_minutes', e.draw_every_minutes, 'last_draw_at', e.last_draw_at,
      'resale_enabled', e.resale_enabled, 'resale_cap_pct', e.resale_cap_pct, 'fee_org_pct', e.fee_org_pct, 'fee_platform_pct', e.fee_platform_pct,
      'created_by', e.created_by, 'capacity', public._event_capacity(e.id), 'gate_needed', public._gate_needed(e)),
    'size', public._size_def(public._scale(e)),
    'team_plan', public._team_plan(e),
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

-- home: every event card also says which team its size needs and who is there already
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
      'audit', s.role in ('owner', 'manager', 'finance'), 'team', s.role <> 'gate', 'assistant', s.role <> 'gate'),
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
        'run', public._runs_event(s, e.id),
        'plan', pl.plan,
        'team_plan', public._team_plan(e)) as x
      from public.events e
      cross join lateral (select public._plan(e) as plan) pl
      where not e.is_loadtest and public._sees_event(s, e.id)) ev));
end $$;

-- ================================================================ creating an event: the size comes first and brings its setup
-- The assistant (or the person) drafts; someone who may run events publishes. The size is stored for good; how fans buy,
-- the resale cap and the per-person limit start from what that size calls for, unless the draft says otherwise.
create or replace function public.console_publish_event(p_session text, p_draft jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; eid uuid; slug text; t jsonb; i int := 0; n int; sc text; strat text; cap_pct int; total int := 0; sz jsonb;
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
  cap_pct := greatest(100, least(coalesce((p_draft->>'resale_cap_pct')::int, (sz->>'resale_cap_pct')::int), 150));
  slug := trim(both '-' from regexp_replace(lower(p_draft->>'name'), '[^a-z0-9]+', '-', 'g'));
  slug := left(slug, 40) || '-' || substr(encode(extensions.gen_random_bytes(3), 'hex'), 1, 4);
  insert into public.events(slug, name, subtitle, venue, starts_at, description, golive_at, admit_per_sec, admit_burst,
                            max_per_person, created_by, scale, requires_account, registration_required, resale_cap_pct)
  values (slug, left(p_draft->>'name', 80), left(p_draft->>'subtitle', 120), left(p_draft->>'venue', 120),
          nullif(p_draft->>'starts_at', '')::timestamptz, left(p_draft->>'description', 1200),
          now() + make_interval(secs => greatest(0, least(coalesce((p_draft->>'golive_in_seconds')::int, 0), 86400))),
          3, 5, greatest(1, least(coalesce((p_draft->>'max_per_person')::int, (sz->>'max_per_person')::int), 10)), s.name,
          sc, strat = 'registration', strat = 'registration', cap_pct)
  returning id into eid;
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
  perform public._audit(s.name, s.role, 'Eveniment publicat', (p_draft->>'name') || ' · ' || lower(sz->>'label'), 'allowed');
  return jsonb_build_object('ok', true, 'slug', slug, 'scale', sc);
end $$;

-- ================================================================ bot protection: built in, the platform's defaults, always on
-- (the organizers' page and its settings are gone; a pause or strict mode set from it would otherwise stay on with nobody able to see it)
delete from public.settings where key = 'bot';

-- ================================================================ permissions: the 011 lists, without size changes and bot settings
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
  public.gate_alert(text, text, text, text)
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
