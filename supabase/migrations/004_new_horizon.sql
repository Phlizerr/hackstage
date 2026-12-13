-- New Horizon: euro prices, real-looking example events, nominal tickets with date of birth.
-- Prices are whole euros from here on (the int columns are unchanged; only the meaning of the unit moves from lei to €).
-- Safe to run on the live database: no table is dropped or truncated, only the old 5-argument checkout()
-- is replaced by one with an optional date of birth (older callers, like the k6 load test, keep working).

-- ================================================================ schema
alter table public.events add column if not exists ends_at timestamptz;   -- multi-day events (festivals)
alter table public.events add column if not exists kind text;             -- Festival, Concert, Stand-up…
alter table public.events add column if not exists accent text;           -- the event's own colour, used on its cover
alter table public.tickets add column if not exists holder_dob date;      -- nominal ticket: name + date of birth
alter table public.ticket_types add column if not exists addon boolean not null default false;  -- extras like camping: not a way in on their own

-- ================================================================ example events
-- Events created by the AI agent during earlier testing were priced in lei: hide them from the public list (kept, not deleted).
update public.events set listed = false where created_by is not null;

-- Sunset Session stays (same slug and 3 ticket types, so tests and old links keep working), now in euros.
update public.events set name = 'Sunset Session', subtitle = 'DJ sets la apus, pe plaja din Costinești',
  venue = 'NIBIRU Arena, Costinești', starts_at = '2027-07-17 19:00:00+03', ends_at = null,
  kind = 'Petrecere', accent = '#FF9ECF',
  description = 'O seară de muzică electronică la apus, cu picioarele în nisip. Porțile se deschid la 18:00.'
where slug = 'sunset-session';
update public.ticket_types t set price = x.price, description = x.descr
from public.events e, (values ('Acces General', 29, 'Acces în zona principală'),
                              ('Fan Pit', 49, 'Zona din fața scenei'),
                              ('VIP Lounge', 99, 'Lounge cu bar dedicat și terasă')) as x(name, price, descr)
where t.event_id = e.id and e.slug = 'sunset-session' and t.name = x.name;

-- Beach, Please! 2027: the real pass structure and prices from tickets.beach-please.ro (demo values in this prototype).
insert into public.events(slug, name, subtitle, venue, starts_at, ends_at, kind, accent, description, golive_at,
                          admit_per_sec, admit_burst, max_per_person, pow_difficulty)
select 'beach-please-2027', 'Beach, Please! 2027', 'Cel mai mare festival de hip-hop din lume',
       'NIBIRU, Costinești', '2027-07-07 16:00:00+03', '2027-07-11 23:59:00+03', 'Festival', '#B6FF3B',
       'Cinci zile de hip-hop pe malul Mării Negre. Line-up-ul se anunță în curând. Biletele sunt nominale și devin brățară la intrare, pe baza actului de identitate.',
       now() - interval '1 minute', 3, 50, 4, 4
where not exists (select 1 from public.events where slug = 'beach-please-2027');

insert into public.ticket_types(event_id, name, description, price, capacity, sort, addon)
select e.id, x.name, x.descr, x.price, x.cap, x.sort, x.sort = 6 from public.events e,
  (values ('General Access', 'Abonament 5 zile', 179, 90000, 0),
          ('General Access Plus', 'Abonament 5 zile · intrare pe Fast Lane', 189, 25000, 1),
          ('Golden Circle', 'Zona din fața scenei · Fast Lane', 299, 8000, 2),
          ('VIP', 'Zonă VIP, bar și toalete dedicate · Fast Lane', 299, 5000, 3),
          ('Ultra VIP', 'Zonă Ultra VIP cu bar privat · Fast Lane', 399, 1500, 4),
          ('Ultra VIP + Golden Circle', 'Ultra VIP plus acces în Golden Circle', 559, 500, 5),
          ('Camping Pass', '5 nopți, la 200 m de intrare · necesită abonament', 49, 8000, 6)) as x(name, descr, price, cap, sort)
where e.slug = 'beach-please-2027'
  and not exists (select 1 from public.ticket_types t where t.event_id = e.id);

-- Small NIBIRU nights: the "any size of event" side of the platform.
insert into public.events(slug, name, subtitle, venue, starts_at, kind, accent, description, golive_at,
                          admit_per_sec, admit_burst, max_per_person, pow_difficulty)
select x.slug, x.name, x.sub, x.venue, x.starts::timestamptz, x.kind, x.accent, x.descr, now() - interval '1 minute', 3, 50, x.maxpp, 4
from (values
  ('berarie-live', 'Seară live la Berăria NIBIRU', 'Trupă live și bere rece, până după miezul nopții',
   'Berăria NIBIRU, Costinești', '2027-07-24 21:00:00+03', 'Concert', '#FFC857',
   'Concert live în berăria cu cea mai mare terasă din Costinești. Locurile la masă se ocupă în ordinea sosirii.', 6),
  ('stand-up-the-fool', 'Stand-up la The Fool', 'O seară de comedie, trei comedianți',
   'The Fool, Costinești', '2027-08-06 21:30:00+03', 'Stand-up', '#B79CFF',
   'Trei comedianți, un singur microfon. Spectacol pentru 16+, în limba română.', 4),
  ('silent-disco-promenada', 'Silent Disco pe Promenadă', 'Trei canale, căști incluse',
   'Promenada NIBIRU, Costinești', '2027-08-14 22:00:00+03', 'Petrecere', '#7FD4FF',
   'Alegi canalul, dansezi cum vrei. Căștile se ridică la intrare și se returnează la plecare.', 6)
) as x(slug, name, sub, venue, starts, kind, accent, descr, maxpp)
where not exists (select 1 from public.events e where e.slug = x.slug);

insert into public.ticket_types(event_id, name, description, price, capacity, sort)
select e.id, x.name, x.descr, x.price, x.cap, x.sort
from public.events e join (values
  ('berarie-live', 'Acces General', 'Intrare în berărie', 16, 1500, 0),
  ('berarie-live', 'Loc la masă', 'Loc garantat la masă', 25, 200, 1),
  ('stand-up-the-fool', 'Bilet', 'Loc nenumerotat', 10, 250, 0),
  ('silent-disco-promenada', 'Intrare cu căști', 'Căști incluse', 5, 400, 0)
) as x(slug, name, descr, price, cap, sort) on x.slug = e.slug
where not exists (select 1 from public.ticket_types t where t.event_id = e.id);

-- ================================================================ functions
-- Public lists now carry the cover data (kind, accent, end date).
create or replace function public.public_home()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'starts_at'), '[]'::jsonb) from (
    select jsonb_build_object(
      'slug', e.slug, 'name', e.name, 'subtitle', e.subtitle, 'venue', e.venue,
      'starts_at', e.starts_at, 'ends_at', e.ends_at, 'golive_at', e.golive_at, 'kind', e.kind, 'accent', e.accent,
      'min_price', (select coalesce(min(price) filter (where not addon), min(price)) from public.ticket_types t where t.event_id = e.id),
      'available', (select coalesce(sum(capacity - sold - held) filter (where not addon), 0) from public.ticket_types t where t.event_id = e.id),
      'capacity', (select coalesce(sum(capacity) filter (where not addon), 0) from public.ticket_types t where t.event_id = e.id)
    ) as x
    from public.events e where e.listed and not e.is_loadtest
  ) s
$$;

create or replace function public.public_event(p_slug text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e public.events;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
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
        'capacity', t.capacity, 'available', t.capacity - t.sold - t.held) order by t.addon, t.sort, t.price), '[]'::jsonb)
      from public.ticket_types t where t.event_id = e.id),
    'queue', jsonb_build_object(
      'in_queue', (select count(*) from public.queue_entries q where q.event_id = e.id),
      'admitted_upto', public._admitted_upto(e)),
    'resale_open', (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'open')
  );
end $$;

-- Checkout with an optional date of birth. Same behaviour as before otherwise (payment stub included).
drop function if exists public.checkout(text, uuid, text, text, text);
create or replace function public.checkout(p_token text, p_hold uuid, p_name text, p_email text, p_card text,
                                           p_dob text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare h public.holds; t public.ticket_types; oid uuid; i int; digits text; nm text; dob date;
begin
  select * into h from public.holds where id = p_hold and token = p_token for update;
  if not found then return public._err('hold_not_found'); end if;
  if h.status <> 'active' then return public._err('hold_' || h.status); end if;
  if h.expires_at < now() then
    update public.holds set status = 'expired' where id = h.id;
    update public.ticket_types set held = held - h.qty where id = h.ticket_type_id;
    return public._err('hold_expired');
  end if;
  nm := trim(coalesce(p_name, ''));
  if length(nm) < 2 then return public._err('name_required'); end if;
  if nullif(trim(coalesce(p_dob, '')), '') is not null then
    begin
      dob := trim(p_dob)::date;
    exception when others then
      return public._err('dob_invalid');
    end;
    if dob < date '1900-01-01' or dob > current_date then return public._err('dob_invalid'); end if;
  end if;
  digits := regexp_replace(coalesce(p_card, ''), '\D', '', 'g');
  if length(digits) < 12 or length(digits) > 19 then return public._err('card_invalid'); end if;
  if right(digits, 4) = '0002' then return public._err('card_declined'); end if;
  select * into t from public.ticket_types where id = h.ticket_type_id;
  update public.holds set status = 'converted' where id = h.id;
  update public.ticket_types set held = held - h.qty, sold = sold + h.qty where id = t.id;
  insert into public.orders(event_id, token, buyer_name, buyer_email, total, card_last4)
    values (h.event_id, p_token, nm, nullif(trim(coalesce(p_email, '')), ''), t.price * h.qty, right(digits, 4))
    returning id into oid;
  for i in 1..h.qty loop
    insert into public.tickets(serial, event_id, order_id, ticket_type_id, face_value, holder_name, holder_dob, owner_token, seed)
    values ('NH-' || upper(encode(extensions.gen_random_bytes(4), 'hex')), h.event_id, oid, t.id, t.price,
            case when i = 1 then nm else nm || ' · invitat ' || (i - 1) end,
            case when i = 1 then dob end,
            p_token, encode(extensions.gen_random_bytes(16), 'hex'));
  end loop;
  return jsonb_build_object('ok', true, 'order_id', oid, 'total', t.price * h.qty, 'qty', h.qty);
end $$;

-- A resale buyer may not share the seller's birthday: the reissued ticket drops the old date of birth.
create or replace function public._settle(p_listing uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare l public.resale_listings; b public.resale_bids; e public.events; fp int; fo int;
begin
  select * into l from public.resale_listings where id = p_listing for update;
  if not found or l.status <> 'open' then return; end if;
  select * into b from public.resale_bids where listing_id = l.id order by amount desc, created_at asc limit 1;
  if not found then
    update public.resale_listings set status = 'expired', closed_at = now() where id = l.id;
    update public.tickets set status = 'valid' where id = l.ticket_id and status = 'listed';
    return;
  end if;
  select * into e from public.events where id = l.event_id;
  fp := round(b.amount * e.fee_platform_pct / 100.0);
  fo := round(b.amount * e.fee_org_pct / 100.0);
  update public.resale_listings set status = 'sold', winner_token = b.bidder_token, final_price = b.amount,
    fee_platform = fp, fee_org = fo, seller_payout = b.amount - fp - fo, closed_at = now() where id = l.id;
  -- the old ticket dies: new version + new secret seed, so the seller's QR stops working
  update public.tickets set owner_token = b.bidder_token, holder_name = b.bidder_name, holder_dob = null,
    version = version + 1, seed = encode(extensions.gen_random_bytes(16), 'hex'), status = 'valid' where id = l.ticket_id;
end $$;

-- Wallet: adds date of birth and the event's cover data.
create or replace function public.my_tickets(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public._settle_due();
  return jsonb_build_object('ok', true, 'server_now', now(),
    'tickets', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', tk.id, 'serial', tk.serial, 'seed', tk.seed, 'version', tk.version, 'status', tk.status,
      'holder', tk.holder_name, 'dob', tk.holder_dob, 'face_value', tk.face_value, 'type', tt.name, 'checked_in_at', tk.checked_in_at,
      'event', jsonb_build_object('slug', e.slug, 'name', e.name, 'venue', e.venue, 'starts_at', e.starts_at,
        'ends_at', e.ends_at, 'kind', e.kind, 'accent', e.accent,
        'resale_cap_pct', e.resale_cap_pct, 'fee_platform_pct', e.fee_platform_pct, 'fee_org_pct', e.fee_org_pct),
      'listing', (select jsonb_build_object('id', l.id, 'min_price', l.min_price, 'cap_price', l.cap_price, 'ends_at', l.ends_at,
                    'best_bid', (select max(amount) from public.resale_bids b where b.listing_id = l.id),
                    'bids', (select count(*) from public.resale_bids b where b.listing_id = l.id))
                  from public.resale_listings l where l.ticket_id = tk.id and l.status = 'open' limit 1)
    ) order by tk.created_at desc), '[]'::jsonb)
    from public.tickets tk join public.ticket_types tt on tt.id = tk.ticket_type_id
    join public.events e on e.id = tk.event_id where tk.owner_token = p_token),
    'sold', (select coalesce(jsonb_agg(jsonb_build_object(
      'serial', tk.serial, 'type', tt.name, 'event', e.name, 'final_price', l.final_price,
      'fee_platform', l.fee_platform, 'fee_org', l.fee_org, 'seller_payout', l.seller_payout, 'closed_at', l.closed_at
    ) order by l.closed_at desc), '[]'::jsonb)
    from public.resale_listings l join public.tickets tk on tk.id = l.ticket_id
    join public.ticket_types tt on tt.id = tk.ticket_type_id join public.events e on e.id = l.event_id
    where l.seller_token = p_token and l.status = 'sold')
  );
end $$;

-- Gate list: adds the holder's date of birth, so staff can match it against an ID.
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
  return jsonb_build_object('ok', true, 'server_now', now(),
    'event', jsonb_build_object('slug', e.slug, 'name', e.name, 'venue', e.venue),
    'tickets', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', tk.id, 'v', tk.version, 'seed', tk.seed, 'holder', tk.holder_name, 'dob', tk.holder_dob, 'serial', tk.serial,
      'type', tt.name, 'in', tk.status = 'checked_in')), '[]'::jsonb)
      from public.tickets tk join public.ticket_types tt on tt.id = tk.ticket_type_id where tk.event_id = e.id));
end $$;

-- Audit text in euros.
create or replace function public.console_update_price(p_session text, p_type uuid, p_price int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.ticket_types;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.ticket_types where id = p_type;
  if not found then return public._err('type_not_found'); end if;
  if s.role not in ('owner', 'manager') then
    perform public._audit(s.name, s.role, 'Încercare modificare preț', t.name || ': ' || t.price || ' € → ' || p_price || ' €', 'denied');
    return public._err('permission_denied');
  end if;
  if p_price is null or p_price < 0 or p_price > 100000 then return public._err('invalid_price'); end if;
  update public.ticket_types set price = p_price where id = p_type;
  perform public._audit(s.name, s.role, 'Modificare preț', t.name || ': ' || t.price || ' € → ' || p_price || ' €', 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ permissions
revoke execute on function public.checkout(text, uuid, text, text, text, text) from public;
grant execute on function public.checkout(text, uuid, text, text, text, text) to anon, authenticated;
revoke execute on function public._settle(uuid) from public, anon, authenticated;

-- let PostgREST pick up the new checkout() signature right away
notify pgrst, 'reload schema';
