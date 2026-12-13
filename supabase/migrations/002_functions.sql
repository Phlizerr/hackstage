-- Nibiru Ticket prototype — business logic as RPC functions

-- ================================================================ helpers
create or replace function public._admitted_upto(e public.events)
returns bigint language sql stable as $$
  select case when now() < e.golive_at then 0
              else e.admit_burst + floor(extract(epoch from (now() - e.golive_at)) * e.admit_per_sec)::bigint end
$$;

-- Fair queue: everyone who joined before go-live gets a random place at go-live.
create or replace function public._ensure_shuffled(p_event uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare e public.events; n bigint;
begin
  select * into e from public.events where id = p_event;
  if e.shuffled or now() < e.golive_at then return; end if;
  select * into e from public.events where id = p_event for update;
  if e.shuffled then return; end if;
  with r as (
    select id, row_number() over (order by random()) as rn
    from public.queue_entries where event_id = p_event and pre_golive
  )
  update public.queue_entries q set position = r.rn from r where q.id = r.id;
  get diagnostics n = row_count;
  update public.events set shuffled = true, next_pos = n where id = p_event;
end $$;

create or replace function public._release_expired(p_type uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  with x as (
    update public.holds set status = 'expired'
    where ticket_type_id = p_type and status = 'active' and expires_at < now()
    returning qty
  ) select coalesce(sum(qty), 0) into n from x;
  if n > 0 then update public.ticket_types set held = held - n where id = p_type; end if;
end $$;

create or replace function public._staff(p_session text)
returns public.staff language sql stable security definer set search_path = public as $$
  select s.* from public.staff s join public.staff_sessions ss on ss.staff_id = s.id where ss.token = p_session
$$;

create or replace function public._audit(p_actor text, p_role text, p_action text, p_detail text, p_outcome text)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log(actor, role, action, detail, outcome) values (p_actor, p_role, p_action, p_detail, p_outcome)
$$;

create or replace function public._err(p_code text, p_extra jsonb default '{}'::jsonb)
returns jsonb language sql immutable as $$ select jsonb_build_object('ok', false, 'error', p_code) || p_extra $$;

-- ================================================================ public: events
create or replace function public.public_home()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'starts_at'), '[]'::jsonb) from (
    select jsonb_build_object(
      'slug', e.slug, 'name', e.name, 'subtitle', e.subtitle, 'venue', e.venue,
      'starts_at', e.starts_at, 'golive_at', e.golive_at,
      'min_price', (select min(price) from public.ticket_types t where t.event_id = e.id),
      'available', (select coalesce(sum(capacity - sold - held), 0) from public.ticket_types t where t.event_id = e.id),
      'capacity', (select coalesce(sum(capacity), 0) from public.ticket_types t where t.event_id = e.id)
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
      'starts_at', e.starts_at, 'description', e.description, 'golive_at', e.golive_at,
      'max_per_person', e.max_per_person, 'pow_difficulty', e.pow_difficulty,
      'resale_cap_pct', e.resale_cap_pct, 'fee_platform_pct', e.fee_platform_pct, 'fee_org_pct', e.fee_org_pct,
      'admit_per_sec', e.admit_per_sec),
    'types', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'description', t.description, 'price', t.price,
        'capacity', t.capacity, 'available', t.capacity - t.sold - t.held) order by t.sort, t.price), '[]'::jsonb)
      from public.ticket_types t where t.event_id = e.id),
    'queue', jsonb_build_object(
      'in_queue', (select count(*) from public.queue_entries q where q.event_id = e.id),
      'admitted_upto', public._admitted_upto(e)),
    'resale_open', (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'open')
  );
end $$;

-- ================================================================ queue
create or replace function public.queue_status(p_slug text, p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e public.events; q public.queue_entries; upto bigint; avail int;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  perform public._ensure_shuffled(e.id);
  select * into q from public.queue_entries where event_id = e.id and token = p_token;
  if not found then
    return jsonb_build_object('ok', true, 'state', 'not_in_queue', 'golive_at', e.golive_at, 'server_now', now());
  end if;
  if now() < e.golive_at then
    return jsonb_build_object('ok', true, 'state', 'pre_golive', 'golive_at', e.golive_at, 'server_now', now(),
      'in_queue', (select count(*) from public.queue_entries x where x.event_id = e.id));
  end if;
  select coalesce(sum(capacity - sold - held), 0) into avail from public.ticket_types where event_id = e.id;
  upto := public._admitted_upto(e);
  if q.position <= upto then
    return jsonb_build_object('ok', true, 'state', 'admitted', 'position', q.position, 'available', avail,
      'pre_golive', q.pre_golive, 'server_now', now());
  end if;
  return jsonb_build_object('ok', true, 'state', 'waiting', 'position', q.position, 'ahead', q.position - upto,
    'eta_seconds', ceil((q.position - upto) / e.admit_per_sec), 'available', avail,
    'pre_golive', q.pre_golive, 'server_now', now());
end $$;

-- Bot check = proof of work: the device must find a nonce so that sha256(token:nonce) starts with N zeros.
create or replace function public.queue_join(p_slug text, p_token text, p_nonce text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e public.events; pos bigint; h text;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  if p_token is null or length(p_token) < 16 or length(p_token) > 128 then
    insert into public.bot_blocks(event_id, reason) values (e.id, 'invalid_token');
    return public._err('bot_check_failed');
  end if;
  h := encode(extensions.digest(p_token || ':' || coalesce(p_nonce, ''), 'sha256'), 'hex');
  if left(h, e.pow_difficulty) <> repeat('0', e.pow_difficulty) then
    insert into public.bot_blocks(event_id, reason) values (e.id, 'proof_of_work_failed');
    return public._err('bot_check_failed');
  end if;
  if exists (select 1 from public.queue_entries where event_id = e.id and token = p_token) then
    return public.queue_status(p_slug, p_token);
  end if;
  if now() < e.golive_at then
    insert into public.queue_entries(event_id, token, pre_golive) values (e.id, p_token, true)
    on conflict (event_id, token) do nothing;
  else
    perform public._ensure_shuffled(e.id);
    update public.events set next_pos = next_pos + 1 where id = e.id returning next_pos into pos;
    insert into public.queue_entries(event_id, token, pre_golive, position) values (e.id, p_token, false, pos)
    on conflict (event_id, token) do nothing;
  end if;
  return public.queue_status(p_slug, p_token);
end $$;

-- ================================================================ reserve + checkout
create or replace function public.reserve(p_slug text, p_token text, p_type uuid, p_qty int)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e public.events; q public.queue_entries; t public.ticket_types; owned int; hid uuid; exp timestamptz;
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
  select coalesce(sum(qty), 0) into owned from public.holds
    where token = p_token and event_id = e.id and status = 'active' and expires_at > now();
  owned := owned + (select count(*) from public.tickets tk join public.orders o on o.id = tk.order_id
                    where o.token = p_token and o.event_id = e.id);
  if owned + p_qty > e.max_per_person then
    return public._err('limit_reached', jsonb_build_object('max', e.max_per_person, 'owned', owned));
  end if;
  perform public._release_expired(p_type);
  -- atomic hold: succeeds only if stock is still there at the moment of the write
  update public.ticket_types set held = held + p_qty
    where id = p_type and event_id = e.id and held + sold + p_qty <= capacity
    returning * into t;
  if not found then return public._err('sold_out'); end if;
  exp := now() + interval '10 minutes';
  insert into public.holds(event_id, ticket_type_id, token, qty, expires_at)
    values (e.id, t.id, p_token, p_qty, exp) returning id into hid;
  return jsonb_build_object('ok', true, 'hold_id', hid, 'expires_at', exp, 'server_now', now(),
    'type', t.name, 'price', t.price, 'qty', p_qty, 'total', t.price * p_qty);
end $$;

create or replace function public.release_hold(p_token text, p_hold uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare h public.holds;
begin
  select * into h from public.holds where id = p_hold and token = p_token for update;
  if not found or h.status <> 'active' then return public._err('hold_not_found'); end if;
  update public.holds set status = 'cancelled' where id = h.id;
  update public.ticket_types set held = held - h.qty where id = h.ticket_type_id;
  return jsonb_build_object('ok', true);
end $$;

-- Payment is a stub: cards ending in 0002 are declined (same convention as Stripe test cards).
create or replace function public.checkout(p_token text, p_hold uuid, p_name text, p_email text, p_card text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare h public.holds; t public.ticket_types; oid uuid; i int; digits text; nm text;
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
    insert into public.tickets(serial, event_id, order_id, ticket_type_id, face_value, holder_name, owner_token, seed)
    values ('NBR-' || upper(encode(extensions.gen_random_bytes(4), 'hex')), h.event_id, oid, t.id, t.price,
            case when i = 1 then nm else nm || ' · invitat ' || (i - 1) end,
            p_token, encode(extensions.gen_random_bytes(16), 'hex'));
  end loop;
  return jsonb_build_object('ok', true, 'order_id', oid, 'total', t.price * h.qty, 'qty', h.qty);
end $$;

-- ================================================================ resale (capped auction)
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
  update public.tickets set owner_token = b.bidder_token, holder_name = b.bidder_name, version = version + 1,
    seed = encode(extensions.gen_random_bytes(16), 'hex'), status = 'valid' where id = l.ticket_id;
end $$;

create or replace function public._settle_due()
returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select id from public.resale_listings where status = 'open' and ends_at < now() loop
    perform public._settle(r.id);
  end loop;
end $$;

create or replace function public.resale_list(p_token text, p_ticket uuid, p_min_price int, p_minutes int default 3)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tk public.tickets; e public.events; cap int; lid uuid;
begin
  select * into tk from public.tickets where id = p_ticket and owner_token = p_token for update;
  if not found then return public._err('ticket_not_found'); end if;
  if tk.status <> 'valid' then return public._err('ticket_not_listable'); end if;
  select * into e from public.events where id = tk.event_id;
  cap := floor(tk.face_value * e.resale_cap_pct / 100.0);
  if p_min_price is null or p_min_price < 1 or p_min_price > cap then
    return public._err('price_out_of_range', jsonb_build_object('cap', cap));
  end if;
  insert into public.resale_listings(ticket_id, event_id, seller_token, min_price, cap_price, ends_at)
    values (tk.id, tk.event_id, p_token, p_min_price, cap, now() + make_interval(mins => greatest(1, least(coalesce(p_minutes, 3), 60))))
    returning id into lid;
  update public.tickets set status = 'listed' where id = tk.id;
  return jsonb_build_object('ok', true, 'listing_id', lid, 'cap', cap);
end $$;

create or replace function public.resale_market(p_slug text, p_token text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events;
begin
  perform public._settle_due();
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  return jsonb_build_object('ok', true, 'server_now', now(), 'listings', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'type', tt.name, 'face_value', tk.face_value, 'min_price', l.min_price, 'cap_price', l.cap_price,
      'ends_at', l.ends_at, 'mine', l.seller_token = p_token,
      'best_bid', (select max(amount) from public.resale_bids b where b.listing_id = l.id),
      'best_is_mine', (select b.bidder_token = p_token from public.resale_bids b where b.listing_id = l.id
                       order by amount desc, created_at asc limit 1),
      'bids', (select count(*) from public.resale_bids b where b.listing_id = l.id)
    ) order by l.ends_at), '[]'::jsonb)
    from public.resale_listings l join public.tickets tk on tk.id = l.ticket_id
    join public.ticket_types tt on tt.id = tk.ticket_type_id
    where l.event_id = e.id and l.status = 'open'));
end $$;

create or replace function public.resale_bid(p_token text, p_listing uuid, p_amount int, p_name text, p_card text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.resale_listings; best int; digits text; held int; e public.events;
begin
  perform public._settle_due();
  select * into l from public.resale_listings where id = p_listing for update;
  if not found or l.status <> 'open' then return public._err('listing_closed'); end if;
  if l.seller_token = p_token then return public._err('own_listing'); end if;
  if length(trim(coalesce(p_name, ''))) < 2 then return public._err('name_required'); end if;
  digits := regexp_replace(coalesce(p_card, ''), '\D', '', 'g');
  if length(digits) < 12 then return public._err('card_invalid'); end if;
  if right(digits, 4) = '0002' then return public._err('card_declined'); end if;
  select * into e from public.events where id = l.event_id;
  select count(*) into held from public.tickets where owner_token = p_token and event_id = l.event_id;
  if held >= e.max_per_person then return public._err('limit_reached', jsonb_build_object('max', e.max_per_person)); end if;
  select max(amount) into best from public.resale_bids where listing_id = l.id;
  if p_amount is null or p_amount > l.cap_price then
    return public._err('above_cap', jsonb_build_object('cap', l.cap_price));
  end if;
  if p_amount < l.min_price or (best is not null and p_amount <= best) then
    return public._err('bid_too_low', jsonb_build_object('min', greatest(l.min_price, coalesce(best + 1, l.min_price))));
  end if;
  insert into public.resale_bids(listing_id, bidder_token, bidder_name, amount) values (l.id, p_token, trim(p_name), p_amount);
  if p_amount = l.cap_price then
    perform public._settle(l.id);   -- a bid at the cap wins instantly; ties go to whoever got there first
    return jsonb_build_object('ok', true, 'won', true, 'price', p_amount);
  end if;
  return jsonb_build_object('ok', true, 'won', false, 'price', p_amount);
end $$;

create or replace function public.resale_accept(p_token text, p_listing uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.resale_listings;
begin
  select * into l from public.resale_listings where id = p_listing and seller_token = p_token;
  if not found or l.status <> 'open' then return public._err('listing_closed'); end if;
  if not exists (select 1 from public.resale_bids where listing_id = l.id) then return public._err('no_bids'); end if;
  perform public._settle(l.id);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.resale_cancel(p_token text, p_listing uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.resale_listings;
begin
  select * into l from public.resale_listings where id = p_listing and seller_token = p_token for update;
  if not found or l.status <> 'open' then return public._err('listing_closed'); end if;
  update public.resale_listings set status = 'cancelled', closed_at = now() where id = l.id;
  update public.tickets set status = 'valid' where id = l.ticket_id and status = 'listed';
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ wallet
create or replace function public.my_tickets(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public._settle_due();
  return jsonb_build_object('ok', true, 'server_now', now(),
    'tickets', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', tk.id, 'serial', tk.serial, 'seed', tk.seed, 'version', tk.version, 'status', tk.status,
      'holder', tk.holder_name, 'face_value', tk.face_value, 'type', tt.name, 'checked_in_at', tk.checked_in_at,
      'event', jsonb_build_object('slug', e.slug, 'name', e.name, 'venue', e.venue, 'starts_at', e.starts_at,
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

-- ================================================================ console (organizer)
create or replace function public.staff_login(p_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; tok text;
begin
  select * into s from public.staff where pin = trim(coalesce(p_pin, ''));
  if not found then return public._err('invalid_pin'); end if;
  tok := encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.staff_sessions(token, staff_id) values (tok, s.id);
  perform public._audit(s.name, s.role, 'Autentificare în consolă', null, 'allowed');
  return jsonb_build_object('ok', true, 'session', tok, 'name', s.name, 'role', s.role);
end $$;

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
      'is_loadtest', e.is_loadtest, 'created_by', e.created_by, 'admit_per_sec', e.admit_per_sec,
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
    ) order by e.is_loadtest, e.created_at desc), '[]'::jsonb) from public.events e)
  );
end $$;

create or replace function public.console_update_price(p_session text, p_type uuid, p_price int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.ticket_types;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.ticket_types where id = p_type;
  if not found then return public._err('type_not_found'); end if;
  if s.role not in ('owner', 'manager') then
    perform public._audit(s.name, s.role, 'Încercare modificare preț', t.name || ': ' || t.price || ' → ' || p_price || ' lei', 'denied');
    return public._err('permission_denied');
  end if;
  if p_price is null or p_price < 0 or p_price > 100000 then return public._err('invalid_price'); end if;
  update public.ticket_types set price = p_price where id = p_type;
  perform public._audit(s.name, s.role, 'Modificare preț', t.name || ': ' || t.price || ' → ' || p_price || ' lei', 'allowed');
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.console_audit(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'gate' then
    perform public._audit(s.name, s.role, 'Încercare acces jurnal de audit', null, 'denied');
    return public._err('permission_denied');
  end if;
  return jsonb_build_object('ok', true, 'rows', (select coalesce(jsonb_agg(to_jsonb(a) order by a.id desc), '[]'::jsonb)
    from (select * from public.audit_log order by id desc limit 60) a));
end $$;

create or replace function public.console_team(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  return jsonb_build_object('ok', true, 'team', (select coalesce(jsonb_agg(jsonb_build_object(
    'name', st.name, 'role', st.role, 'invited_by', st.invited_by, 'created_at', st.created_at,
    'pin', case when s.role in ('owner', 'manager') and st.role <> 'owner' then st.pin else '••••' end
  ) order by st.created_at), '[]'::jsonb) from public.staff st));
end $$;

create or replace function public.console_invite(p_session text, p_name text, p_role text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; newpin text; tries int := 0;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role not in ('owner', 'manager') or p_role not in ('manager', 'finance', 'gate') or (s.role = 'manager' and p_role = 'manager') then
    perform public._audit(s.name, s.role, 'Încercare invitare membru', coalesce(p_name, '') || ' ca ' || coalesce(p_role, ''), 'denied');
    return public._err('permission_denied');
  end if;
  if length(trim(coalesce(p_name, ''))) < 2 then return public._err('name_required'); end if;
  if (select count(*) from public.staff) >= 60 then return public._err('team_full'); end if;
  loop
    newpin := lpad((floor(random() * 900000) + 100000)::int::text, 6, '0');
    exit when not exists (select 1 from public.staff where pin = newpin) or tries > 20;
    tries := tries + 1;
  end loop;
  insert into public.staff(name, role, pin, invited_by) values (trim(p_name), p_role, newpin, s.name);
  perform public._audit(s.name, s.role, 'Membru invitat', trim(p_name) || ' ca ' || p_role, 'allowed');
  return jsonb_build_object('ok', true, 'pin', newpin);
end $$;

-- The AI agent drafts; a human with the right role publishes.
create or replace function public.console_publish_event(p_session text, p_draft jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; eid uuid; slug text; t jsonb; i int := 0; n int;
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
  slug := trim(both '-' from regexp_replace(lower(p_draft->>'name'), '[^a-z0-9]+', '-', 'g'));
  slug := left(slug, 40) || '-' || substr(encode(extensions.gen_random_bytes(3), 'hex'), 1, 4);
  insert into public.events(slug, name, subtitle, venue, starts_at, description, golive_at, admit_per_sec, admit_burst,
                            max_per_person, created_by)
  values (slug, left(p_draft->>'name', 80), left(p_draft->>'subtitle', 120), left(p_draft->>'venue', 120),
          nullif(p_draft->>'starts_at', '')::timestamptz, left(p_draft->>'description', 1200),
          now() + make_interval(secs => greatest(0, least(coalesce((p_draft->>'golive_in_seconds')::int, 0), 86400))),
          3, 5, greatest(1, least(coalesce((p_draft->>'max_per_person')::int, 4), 10)), s.name)
  returning id into eid;
  for t in select * from jsonb_array_elements(p_draft->'ticket_types') loop
    exit when i >= 6;
    insert into public.ticket_types(event_id, name, description, price, capacity, sort)
    values (eid, left(t->>'name', 60), left(t->>'description', 200),
            greatest(0, least(coalesce((t->>'price')::int, 0), 100000)),
            greatest(1, least(coalesce((t->>'capacity')::int, 100), 100000)), i);
    i := i + 1;
  end loop;
  perform public._audit(s.name, s.role, 'Eveniment publicat', p_draft->>'name', 'allowed');
  return jsonb_build_object('ok', true, 'slug', slug);
end $$;

-- ================================================================ gate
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
      'id', tk.id, 'v', tk.version, 'seed', tk.seed, 'holder', tk.holder_name, 'serial', tk.serial,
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

-- ================================================================ proof: audit + load test results
create or replace function public.inventory_audit(p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  return jsonb_build_object('ok', true, 'server_now', now(), 'event', e.name,
    'types', (select coalesce(jsonb_agg(jsonb_build_object(
      'name', t.name, 'capacity', t.capacity, 'sold', t.sold, 'held', t.held,
      'tickets_issued', (select count(*) from public.tickets tk where tk.ticket_type_id = t.id),
      'active_holds', (select coalesce(sum(qty), 0) from public.holds h where h.ticket_type_id = t.id and h.status = 'active'),
      'oversold', greatest(0, t.sold + t.held - t.capacity)) order by t.sort), '[]'::jsonb)
      from public.ticket_types t where t.event_id = e.id),
    'duplicate_serials', (select count(*) - count(distinct serial) from public.tickets tk where tk.event_id = e.id),
    'orders', (select count(*) from public.orders o where o.event_id = e.id),
    'queue', (select count(*) from public.queue_entries q where q.event_id = e.id),
    'bots_blocked', (select count(*) from public.bot_blocks b where b.event_id = e.id));
end $$;

create or replace function public.loadtest_report(p_key text, p_summary jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if p_key is null or p_key <> (select value from public.settings where key = 'loadtest_key') then
    return public._err('bad_key');
  end if;
  insert into public.loadtest_runs(summary) values (p_summary);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.loadtest_results()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'runs', coalesce(jsonb_agg(jsonb_build_object('at', r.at, 'summary', r.summary) order by r.at desc), '[]'::jsonb))
  from (select * from public.loadtest_runs order by at desc limit 5) r
$$;

-- Resets the load-test event between runs (needs the load-test key).
create or replace function public.loadtest_reset(p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events;
begin
  if p_key is null or p_key <> (select value from public.settings where key = 'loadtest_key') then
    return public._err('bad_key');
  end if;
  select * into e from public.events where is_loadtest limit 1;
  delete from public.queue_entries where event_id = e.id;
  delete from public.holds where event_id = e.id;
  delete from public.tickets where event_id = e.id;
  delete from public.orders where event_id = e.id;
  delete from public.bot_blocks where event_id = e.id;
  update public.ticket_types set held = 0, sold = 0 where event_id = e.id;
  update public.events set shuffled = false, next_pos = 0, golive_at = now() + interval '20 seconds' where id = e.id;
  return jsonb_build_object('ok', true, 'golive_at', now() + interval '20 seconds');
end $$;

-- Used only by the AI agent edge function (service role).
create or replace function public.agent_check(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; n int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role not in ('owner', 'manager') then
    perform public._audit(s.name, s.role, 'Încercare folosire agent AI', null, 'denied');
    return public._err('permission_denied');
  end if;
  select count(*) into n from public.agent_usage where at > now() - interval '1 day';
  if n >= 400 then return public._err('daily_limit'); end if;
  insert into public.agent_usage(staff_id) values (s.id);
  return jsonb_build_object('ok', true, 'name', s.name, 'role', s.role);
end $$;

-- ================================================================ permissions
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.public_home(), public.public_event(text), public.queue_status(text, text), public.queue_join(text, text, text),
  public.reserve(text, text, uuid, int), public.release_hold(text, uuid), public.checkout(text, uuid, text, text, text),
  public.resale_list(text, uuid, int, int), public.resale_market(text, text), public.resale_bid(text, uuid, int, text, text),
  public.resale_accept(text, uuid), public.resale_cancel(text, uuid), public.my_tickets(text),
  public.staff_login(text), public.console_overview(text), public.console_update_price(text, uuid, int),
  public.console_audit(text), public.console_team(text), public.console_invite(text, text, text),
  public.console_publish_event(text, jsonb), public.gate_manifest(text, text), public.gate_sync(text, jsonb),
  public.inventory_audit(text), public.loadtest_report(text, jsonb), public.loadtest_results(), public.loadtest_reset(text)
to anon, authenticated;
grant execute on function public.agent_check(text) to service_role;
