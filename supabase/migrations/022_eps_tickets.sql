-- 022 · UAN: ticket data from the festival's own ticketing provider (EPS).
-- UAN does not need New Horizon's ticketing: an edition can sell through EPS, and UAN imports EPS's export (orders and
-- tickets with their barcodes, holders and refunds). Imported tickets land in the same orders and tickets tables, so the
-- overview, the plan, the live board and the statement read them like any other; the scanner admits their barcodes.
--   events.ticketing   'own' (New Horizon sells) or 'eps' (imported); an edition with sales can't switch
--   orders.ext_ref     the provider's order number;  tickets.ext_code  the provider's barcode;  tickets.status 'void' = refunded
--   ticket_imports     one line per import: file, rows, added, updated, unchanged, errors, who, when
-- The statement counts refunds (void tickets). The demo's past edition, Beach, Please! 2026, is seeded by _uan_bp2026_seed()
-- (deliver/demo-start.sql, dev-server --demo) exactly as an EPS import would have left it: deterministic, so a file exported
-- from it (deliver/eps-bp2026-rambursari.csv) matches every database it was seeded in.

alter table public.events add column if not exists ticketing text not null default 'own';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'events_ticketing_check') then
    alter table public.events add constraint events_ticketing_check check (ticketing in ('own', 'eps'));
  end if;
end $$;
alter table public.orders add column if not exists ext_ref text;
alter table public.tickets add column if not exists ext_code text;
create unique index if not exists orders_ext_ref on public.orders(event_id, ext_ref) where ext_ref is not null;
create unique index if not exists tickets_ext_code on public.tickets(event_id, ext_code) where ext_code is not null;
-- an order's tickets (totals after an import)
create index if not exists tickets_order_idx on public.tickets(order_id);

create table if not exists public.ticket_imports (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  file_name text,
  n_rows int not null default 0, added int not null default 0, updated int not null default 0, unchanged int not null default 0,
  errors jsonb not null default '[]'::jsonb,
  by_name text,
  at timestamptz not null default now()
);
alter table public.ticket_imports enable row level security;

-- ---------------------------------------------------------------- the statement, as in 017, with refunds (void tickets)
create or replace function public._statement(e public.events)
returns jsonb language sql stable security definer set search_path = public as $$
  with o as (select count(*) as n, coalesce(sum(total), 0) as gross from public.orders where event_id = e.id),
       f as (select count(*) as n, coalesce(sum(face_value), 0) as amt from public.tickets where event_id = e.id and status = 'void'),
       r as (select count(*) as n, coalesce(sum(final_price), 0)::numeric(12,2) as vol, coalesce(sum(fee_org), 0)::numeric(12,2) as org,
                    coalesce(sum(fee_platform), 0)::numeric(12,2) as plat, coalesce(sum(seller_payout), 0)::numeric(12,2) as pay
             from public.resale_listings where event_id = e.id and status = 'sold'),
       k as (select count(*) filter (where status <> 'void') as issued, count(*) filter (where status = 'checked_in') as inside from public.tickets where event_id = e.id)
  select jsonb_build_object('orders', o.n, 'gross', o.gross, 'refunds', f.amt, 'refunded_tickets', f.n, 'tickets', k.issued, 'checked_in', k.inside,
    'resale_trades', r.n, 'resale_volume', r.vol, 'fee_org', r.org, 'fee_platform', r.plat, 'seller_payouts', r.pay,
    'organizer_net', (o.gross - f.amt + r.org)::numeric(12,2), 'platform_revenue', r.plat,
    'by_type', (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'sold', t.sold, 'price_now', t.price, 'addon', t.addon) order by t.addon, t.sort), '[]'::jsonb)
      from public.ticket_types t where t.event_id = e.id),
    'checks', jsonb_build_array(
      jsonb_build_object('label', 'Revânzare: volumul = plățile către vânzători + comisioanele, la cent', 'ok', r.vol = r.pay + r.org + r.plat,
        'detail', r.vol || ' € = ' || r.pay || ' + ' || r.org || ' + ' || r.plat),
      jsonb_build_object('label', 'Vânzări brute = suma celor ' || o.n || ' comenzi', 'ok', true, 'detail', o.gross || ' €'),
      jsonb_build_object('label', 'Rambursări = valoarea celor ' || f.n || ' bilete anulate', 'ok', true, 'detail', f.amt || ' €'),
      jsonb_build_object('label', 'Netul organizatorului = vânzări − rambursări + comisionul lui de revânzare', 'ok', true, 'detail', (o.gross - f.amt + r.org)::numeric(12,2) || ' €')))
  from o, f, r, k
$$;

-- ---------------------------------------------------------------- the scanner: as in 010, plus the provider's barcode and refunds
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
    'event', jsonb_build_object('slug', e.slug, 'name', e.name, 'venue', e.venue, 'ticketing', e.ticketing),
    'tickets', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', tk.id, 'v', tk.version, 'seed', tk.seed, 'holder', tk.holder_name, 'dob', tk.holder_dob, 'serial', tk.serial,
      'type', tt.name, 'in', tk.status = 'checked_in', 'code', tk.ext_code, 'void', tk.status = 'void')), '[]'::jsonb)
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
    elsif tk.status = 'void' then
      res := res || jsonb_build_array(jsonb_build_object('id', tk.id, 'result', 'void'));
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

-- ---------------------------------------------------------------- how an edition sells, and what was imported
create or replace function public.console_ticketing(p_session text, p_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('permission_denied'); end if;
  return jsonb_build_object('ok', true, 'ticketing', e.ticketing,
    'can_import', e.ticketing = 'eps' and public._runs_event(s, e.id) and e.settled_at is null,
    'can_switch', public._runs_event(s, e.id) and not exists (select 1 from public.orders o where o.event_id = e.id),
    'tickets', (select count(*) from public.tickets where event_id = e.id and ext_code is not null and status <> 'void'),
    'void', (select count(*) from public.tickets where event_id = e.id and ext_code is not null and status = 'void'),
    'orders', (select count(*) from public.orders where event_id = e.id and ext_ref is not null),
    'imports', (select coalesce(jsonb_agg(jsonb_build_object('at', i.at, 'file', i.file_name, 'rows', i.n_rows, 'added', i.added, 'updated', i.updated,
        'unchanged', i.unchanged, 'errors', jsonb_array_length(i.errors), 'by', i.by_name) order by i.at desc), '[]'::jsonb)
      from (select * from public.ticket_imports where event_id = e.id order by at desc limit 10) i));
end $$;

create or replace function public.console_ticketing_set(p_session text, p_slug text, p_source text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if p_source not in ('own', 'eps') then return public._err('bad_input'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._runs_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare schimbare vânzare bilete', p_slug, 'denied');
    return public._err('permission_denied');
  end if;
  if e.ticketing = p_source then return jsonb_build_object('ok', true, 'ticketing', e.ticketing); end if;
  if exists (select 1 from public.orders o where o.event_id = e.id) then return public._err('has_sales'); end if;
  -- an edition sold through EPS is not on New Horizon's public site
  update public.events set ticketing = p_source, listed = case when p_source = 'eps' then false else listed end where id = e.id;
  perform public._audit_ev(s.name, s.role, 'Vânzare bilete schimbată', e.name || ': ' || case p_source when 'eps' then 'prin EPS' else 'pe New Horizon' end, 'ok', e.id);
  return jsonb_build_object('ok', true, 'ticketing', p_source);
end $$;

-- ---------------------------------------------------------------- the import: rows already mapped to our fields by the browser
-- Each row: order_ref, barcode, type, price, sold_at, holder, dob, buyer, status. A barcode seen before is updated (holder,
-- birth date, type, price, a refund); a new one is added; a ticket type the edition doesn't have is created. At most 5.000 rows
-- a call; the browser sends a big file in parts, all counted in one import (p_import).
create or replace function public.console_ticket_import(p_session text, p_slug text, p_rows jsonb, p_file text, p_import uuid default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; e public.events; r jsonb; n int := 0; n_add int := 0; n_upd int := 0; n_same int := 0; errs jsonb := '[]'::jsonb;
  tt_id uuid; oid uuid; tk public.tickets; code text; ref text; tname text; hold text; dob date; price int; at timestamptz; st text;
  touched uuid[] := '{}'; imp uuid := p_import;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._runs_event(s, e.id) then
    perform public._audit(s.name, s.role, 'Încercare import bilete', p_slug, 'denied');
    return public._err('permission_denied');
  end if;
  if e.ticketing <> 'eps' then return public._err('not_external'); end if;
  if e.settled_at is not null then return public._err('settled'); end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then return public._err('empty'); end if;
  if jsonb_array_length(p_rows) > 5000 then return public._err('too_many_rows'); end if;
  if imp is not null and not exists (select 1 from public.ticket_imports where id = imp and event_id = e.id) then imp := null; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    n := n + 1;
    code := nullif(btrim(r->>'barcode'), ''); ref := nullif(btrim(r->>'order_ref'), ''); tname := nullif(btrim(r->>'type'), '');
    hold := nullif(btrim(r->>'holder'), '');
    if code is null or ref is null or tname is null then
      errs := errs || jsonb_build_array(jsonb_build_object('row', coalesce((r->>'line')::int, n), 'error', 'missing')); continue;
    end if;
    begin price := round(replace(r->>'price', ',', '.')::numeric); exception when others then price := null; end;
    if price is null or price < 0 then errs := errs || jsonb_build_array(jsonb_build_object('row', coalesce((r->>'line')::int, n), 'error', 'bad_price')); continue; end if;
    begin at := coalesce(nullif(r->>'sold_at', '')::timestamptz, now()); exception when others then
      errs := errs || jsonb_build_array(jsonb_build_object('row', coalesce((r->>'line')::int, n), 'error', 'bad_date')); continue;
    end;
    begin dob := nullif(r->>'dob', '')::date; exception when others then dob := null; end;
    st := case when lower(coalesce(r->>'status', '')) in ('void', 'refunded', 'cancelled', 'canceled', 'anulat', 'rambursat', 'returnat') then 'void' else 'valid' end;
    select id into tt_id from public.ticket_types where event_id = e.id and lower(name) = lower(tname);
    if tt_id is null then
      insert into public.ticket_types(event_id, name, price, capacity, sort)
      values (e.id, left(tname, 60), price, 0, coalesce((select max(sort) + 1 from public.ticket_types where event_id = e.id), 0)) returning id into tt_id;
    end if;
    select id into oid from public.orders where event_id = e.id and ext_ref = ref;
    if oid is null then
      insert into public.orders(event_id, token, buyer_name, total, created_at, ext_ref)
      values (e.id, 'eps:' || ref, left(coalesce(nullif(btrim(r->>'buyer'), ''), hold, '—'), 120), 0, at, ref) returning id into oid;
    end if;
    touched := touched || oid;
    select * into tk from public.tickets where event_id = e.id and ext_code = code;
    if tk.id is null then
      insert into public.tickets(serial, event_id, order_id, ticket_type_id, face_value, holder_name, holder_dob, owner_token, seed, status, created_at, ext_code)
      values ('EPS-' || upper(substr(md5(e.id::text || code), 1, 12)), e.id, oid, tt_id, price, left(coalesce(hold, '—'), 120), dob, 'eps:' || ref,
              md5(gen_random_uuid()::text), st, at, code);
      n_add := n_add + 1;
    elsif tk.holder_name is distinct from coalesce(left(hold, 120), tk.holder_name) or tk.holder_dob is distinct from coalesce(dob, tk.holder_dob)
       or tk.ticket_type_id <> tt_id or tk.face_value <> price or (st = 'void' and tk.status <> 'void') then
      update public.tickets set holder_name = coalesce(left(hold, 120), holder_name), holder_dob = coalesce(dob, holder_dob), ticket_type_id = tt_id,
        face_value = price, status = case when st = 'void' then 'void' else status end where id = tk.id;
      n_upd := n_upd + 1;
    else
      n_same := n_same + 1;
    end if;
  end loop;
  -- totals: each touched order is the sum of its tickets; each type's sold count is its tickets that aren't refunded
  update public.orders o set total = x.s from (select k.order_id, sum(k.face_value)::int as s from public.tickets k where k.order_id = any(touched) group by k.order_id) x
  where x.order_id = o.id;
  update public.ticket_types t set capacity = greatest(t.capacity, x.n), sold = x.n
  from (select tt.id, (select count(*) from public.tickets k where k.ticket_type_id = tt.id and k.status <> 'void')::int as n
        from public.ticket_types tt where tt.event_id = e.id) x
  where x.id = t.id and (t.sold <> x.n or t.capacity < x.n);
  if imp is null then
    insert into public.ticket_imports(event_id, file_name, n_rows, added, updated, unchanged, errors, by_name)
    values (e.id, left(p_file, 120), n, n_add, n_upd, n_same, errs, s.name) returning id into imp;
  else
    update public.ticket_imports i set n_rows = i.n_rows + n, added = i.added + n_add, updated = i.updated + n_upd, unchanged = i.unchanged + n_same,
      errors = i.errors || errs, at = now() where i.id = imp;
  end if;
  perform public._audit_ev(s.name, s.role, 'Import bilete EPS',
    e.name || ': ' || n_add || ' noi, ' || n_upd || ' actualizate, ' || jsonb_array_length(errs) || ' erori', 'ok', e.id);
  return jsonb_build_object('ok', true, 'import', imp, 'rows', n, 'added', n_add, 'updated', n_upd, 'unchanged', n_same, 'errors', errs);
end $$;

-- ---------------------------------------------------------------- the demo's past edition: Beach, Please! 2026, sold through EPS
-- A number in [0, 1) from a text, the same in every database (so the seed and the files exported from it agree everywhere)
create or replace function public._uan_h(p text)
returns double precision language sql immutable as $$
  select (('x' || substr(md5(p), 1, 7))::bit(28)::int)::double precision / 268435456
$$;

-- p_scale: 1 on Supabase (about 136.000 passes, seconds); the local WASM database and the tests use a fraction
create or replace function public._uan_bp2026_seed(p_scale numeric default 1)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare src uuid := (select id from public.events where slug = 'beach-please-2027'); ev uuid; t record; n int; m int; tbase int := 0; obase int := 0;
  sale_from timestamptz := timestamptz '2025-09-15 12:00+03'; sale_to timestamptz := timestamptz '2026-07-08 12:00+03';
  fn text[] := array['Andrei','Maria','Ioana','Alexandru','Elena','Mihai','Ana','Cristina','Gabriel','Diana','Bogdan','Raluca','Vlad','Irina','Ștefan','Teodora',
    'Răzvan','Bianca','Florin','Alina','Darius','Sara','Tudor','Larisa','Cosmin','Denisa','Matei','Roxana','Luca','Paul','Iulia','Robert','Andra','Victor','Oana',
    'Lucian','Carmen','Radu','Simona','Adrian','Eduard','Bianca','Sebastian','Ilinca','Rareș','Delia','Ionuț','Georgiana'];
  ln text[] := array['Popescu','Ionescu','Popa','Pop','Radu','Dumitru','Stan','Stoica','Gheorghe','Matei','Ciobanu','Rusu','Munteanu','Constantin','Marin','Florea',
    'Ilie','Dinu','Lazăr','Moldovan','Tudor','Neagu','Barbu','Cristea','Enache','Toma','Sandu','Moraru','Nistor','Dobre','Lupu','Mihai','Surdu','Tănase','Preda',
    'Voicu','Văduva','Ene','Oprea','Iordache','Zamfir','Manole','Bălan','Avram','Chiriac','Petcu'];
  -- about one buyer in seven comes from abroad
  xn text[] := array['Lukas Weber','Sofia Rossi','Jakub Nowak','Emma Müller','Ivan Petrov','Hannah Schmidt','Marco Bianchi','Anna Kowalska','Nikola Jovanović',
    'Elif Yılmaz','Dimitar Georgiev','Lena Fischer','Tomáš Novák','Chiara Romano','Mateusz Wiśniewski','Ana Popović'];
  man uuid := (select id from public.staff where pin = '202601'); bia uuid := (select id from public.staff where pin = '202605');
  ops uuid := (select id from public.staff where pin = '202604');
begin
  if src is null then return jsonb_build_object('ok', false, 'error', 'no_2027'); end if;
  select id into ev from public.events where slug = 'beach-please-2026';
  if ev is null then
    insert into public.events(slug, name, subtitle, venue, starts_at, ends_at, kind, accent, description, golive_at, admit_per_sec, admit_burst,
      max_per_person, resale_cap_pct, fee_platform_pct, fee_org_pct, listed, scale, brand_id, created_by, created_at, announced_at, resale_enabled, ticketing)
    select 'beach-please-2026', 'Beach, Please! 2026', e.subtitle, e.venue, timestamptz '2026-07-08 16:00+03', timestamptz '2026-07-12 23:59+03', 'Festival', e.accent,
      e.description, sale_from, e.admit_per_sec, e.admit_burst, e.max_per_person, e.resale_cap_pct, e.fee_platform_pct, e.fee_org_pct, false, 'large', e.brand_id,
      'Andreea Marin', timestamptz '2025-09-01 10:00+03', timestamptz '2025-09-10 12:00+03', false, 'eps'
    from public.events e where e.id = src
    returning id into ev;
    -- the site, as 2027's, a year earlier
    delete from public.event_gates where event_id = ev; delete from public.event_areas where event_id = ev; delete from public.event_days where event_id = ev;
    insert into public.event_days(event_id, day_no, day, opens, closes) select ev, day_no, day - 364, opens, closes from public.event_days where event_id = src;
    insert into public.event_areas(event_id, key, name, kind, capacity, sort) select ev, key, name, kind, capacity, sort from public.event_areas where event_id = src;
    insert into public.event_gates(event_id, key, name, area_key, group_key, group_name, kind, opens, closes, sort)
      select ev, key, name, area_key, group_key, group_name, kind, opens, closes, sort from public.event_gates where event_id = src;
    -- the passes at their 2026 prices (the last wave)
    insert into public.ticket_types(event_id, name, description, price, capacity, sort, addon)
    select ev, name, description, case name when 'General Access' then 179 when 'General Access Plus' then 189 when 'Golden Circle' then 299 when 'VIP' then 299
      when 'Ultra VIP' then 399 when 'Ultra VIP + Golden Circle' then 559 when 'Camping Pass' then 49 else price end, capacity, sort, addon
    from public.ticket_types where event_id = src;
    insert into public.ticket_grants(type_id, days, areas)
    select t26.id, g.days, g.areas from public.ticket_types t26 join public.ticket_types t27 on t27.event_id = src and t27.name = t26.name
      join public.ticket_grants g on g.type_id = t27.id where t26.event_id = ev
    on conflict (type_id) do update set days = excluded.days, areas = excluded.areas;
  end if;
  perform public._showcase_join(ev, man, 'Bianca Stan', '2025-09-01', null);
  perform public._showcase_join(ev, bia, 'Sebastian', '2025-09-01', null);
  perform public._showcase_join(ev, ops, 'Andreea Marin', '2026-05-01', null);

  -- the tickets, as EPS exported them on 13 July 2026 (only when the edition has none: reset-demo wipes purchases)
  if not exists (select 1 from public.orders where event_id = ev) then
    for t in select * from public.ticket_types where event_id = ev order by sort loop
      n := case t.name when 'General Access' then 88412 when 'General Access Plus' then 24607 when 'Golden Circle' then 8000 when 'VIP' then 4874
        when 'Ultra VIP' then 1500 when 'Ultra VIP + Golden Circle' then 500 when 'Camping Pass' then 7311 else 0 end;
      n := ceil(n * least(greatest(p_scale, 0.001), 1))::int;
      continue when n = 0;
      m := ceil(n / 2.2)::int;   -- two or three passes an order
      insert into public.orders(event_id, token, buyer_name, total, created_at, ext_ref)
      select ev, 'eps:' || x.ref,
        case when public._uan_h(x.ref || 'x') < 0.14 then xn[1 + floor(public._uan_h(x.ref || 'n') * array_length(xn, 1))::int]
          else fn[1 + floor(public._uan_h(x.ref || 'f') * array_length(fn, 1))::int] || ' ' || ln[1 + floor(public._uan_h(x.ref || 'l') * array_length(ln, 1))::int] end,
        0,
        -- most passes go in the first weeks; a second wave in the last month
        case when public._uan_h(x.ref || 'w') < 0.16 then timestamptz '2026-06-01 10:00+03' + public._uan_h(x.ref || 'd') * (sale_to - timestamptz '2026-06-01 10:00+03')
          else sale_from + power(public._uan_h(x.ref || 'd'), 1.7) * (sale_to - sale_from) end,
        x.ref
      from (select 'BP26-' || lpad((obase + g)::text, 7, '0') as ref from generate_series(1, m) g) x;
      insert into public.tickets(serial, event_id, order_id, ticket_type_id, face_value, holder_name, holder_dob, owner_token, seed, status, created_at, ext_code)
      select 'EPS-' || upper(substr(md5(ev::text || x.code), 1, 12)), ev, o.id, t.id,
        -- the price the buyer paid: lower in the early waves
        t.price - case when o.created_at < timestamptz '2025-11-01 00:00+02' then round(t.price * 0.17) when o.created_at < timestamptz '2026-03-01 00:00+02' then round(t.price * 0.08) else 0 end,
        case when x.g = 1 or (x.g - 1) * m / n <> (x.g - 2) * m / n then o.buyer_name
          else fn[1 + floor(public._uan_h(x.code || 'f') * array_length(fn, 1))::int] || ' ' || ln[1 + floor(public._uan_h(x.code || 'l') * array_length(ln, 1))::int] end,
        date '1976-01-01' + floor(public._uan_h(x.code || 'b') * 11000)::int,
        o.token, md5(x.code), 'valid', o.created_at, x.code
      from (select g::bigint as g, '26' || lpad((tbase + g)::text, 10, '0') as code from generate_series(1, n) g) x
      join public.orders o on o.event_id = ev and o.ext_ref = 'BP26-' || lpad((obase + 1 + (x.g - 1) * m / n)::text, 7, '0');
      tbase := tbase + n; obase := obase + m;
    end loop;
    -- refunds EPS made before the festival (vouchers on its sliding scale): about one pass in two hundred
    update public.tickets set status = 'void' where event_id = ev and public._uan_h(ext_code || 'v') < 0.005;
    update public.orders o set total = x.s from (select k.order_id, sum(k.face_value)::int as s from public.tickets k where k.event_id = ev group by k.order_id) x
    where x.order_id = o.id;
    update public.ticket_types ty set sold = x.n from (select k.ticket_type_id, count(*)::int as n from public.tickets k where k.event_id = ev and k.status <> 'void' group by 1) x
    where x.ticket_type_id = ty.id;
    -- the five days: 96% came; most on the first day, at the gate their pass leads to
    update public.tickets k set status = 'checked_in',
      checked_in_at = (d.day + d.opens)::timestamp at time zone 'Europe/Bucharest' + public._uan_h(k.ext_code || 't') * interval '5 hours',
      entry_gate = case tt.name when 'Camping Pass' then 'camp' when 'VIP' then 'vip' when 'Ultra VIP' then 'vip' when 'Ultra VIP + Golden Circle' then 'vip'
        when 'Golden Circle' then case when public._uan_h(k.ext_code || 'g') < 0.6 then 'gc' else 'n1' end
        else (array['n1','n2','n3','n4','s1','s2','s3'])[1 + floor(public._uan_h(k.ext_code || 'g') * 7)::int] end
    from public.ticket_types tt, public.event_days d
    where k.event_id = ev and tt.id = k.ticket_type_id and k.status = 'valid' and d.event_id = ev
      and public._uan_h(k.ext_code || 'c') < 0.96
      and d.day_no = case when public._uan_h(k.ext_code || 'day') < 0.55 then 1 when public._uan_h(k.ext_code || 'day') < 0.80 then 2
        when public._uan_h(k.ext_code || 'day') < 0.92 then 3 when public._uan_h(k.ext_code || 'day') < 0.97 then 4 else 5 end;
    insert into public.ticket_imports(event_id, file_name, n_rows, added, updated, unchanged, errors, by_name, at)
    select ev, 'eps-bp2026-export-2026-07-13.csv', count(*), count(*), 0, 0, '[]'::jsonb, 'Andreea Marin', timestamptz '2026-07-13 10:12+03'
    from public.tickets where event_id = ev;
  end if;
  return jsonb_build_object('ok', true, 'event', 'beach-please-2026',
    'tickets', (select count(*) from public.tickets where event_id = ev), 'orders', (select count(*) from public.orders where event_id = ev));
end $$;

revoke execute on function public._uan_h(text), public._uan_bp2026_seed(numeric) from public, anon, authenticated;
revoke execute on function public.console_ticketing(text, text), public.console_ticketing_set(text, text, text),
  public.console_ticket_import(text, text, jsonb, text, uuid) from public;
grant execute on function public.console_ticketing(text, text), public.console_ticketing_set(text, text, text),
  public.console_ticket_import(text, text, jsonb, text, uuid) to anon, authenticated;
