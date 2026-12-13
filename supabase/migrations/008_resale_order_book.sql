-- Resale as an order book (replaces the timed auction).
--   * Sellers list a ticket at the price they want, up to a cap: 1.5× the category's official price (its highest
--     official price so far). The organizer can lower the multiplier per event, down to 100% (face value only).
--     The cap never ratchets: it does not depend on earlier resale prices.
--   * Buyers either buy the cheapest listing now, or place a buy order ("up to X €") that waits.
--   * Matching is automatic, best price first, then first come: a new listing goes to the highest waiting buy order
--     that covers it; a new buy order takes the cheapest listing it covers. The trade happens at the price of the
--     order that was waiting. Nobody can trade with themselves.
--   * Fees: organizer 5%, platform 3%, to the cent, deducted from the seller. The buyer pays exactly the listed price.
--   * Unchanged: every sale reissues the ticket (new version + new secret, the seller's QR dies), a listed ticket's QR is
--     blocked, a gate scan pulls the listing, resale closes 2 hours before the start, one ticket limit per person.
-- Safe to re-run. No table holding data is dropped or truncated; the old auction functions stay, closed to the browser.

-- ================================================================ schema
alter table public.events alter column resale_cap_pct set default 150;
alter table public.events alter column fee_org_pct set default 5;
alter table public.events alter column fee_platform_pct set default 3;
alter table public.events add column if not exists resale_enabled boolean not null default true;
update public.events set resale_cap_pct = 150, fee_org_pct = 5, fee_platform_pct = 3
where resale_cap_pct = 100 and fee_org_pct = 4 and fee_platform_pct = 1.5;   -- only the old defaults; organizer choices stay

-- resale_listings is the "sell" side of the book
alter table public.resale_listings add column if not exists ticket_type_id uuid references public.ticket_types(id) on delete cascade;
alter table public.resale_listings add column if not exists price int;
alter table public.resale_listings add column if not exists listed_at timestamptz;
alter table public.resale_listings add column if not exists seller_account uuid;
alter table public.resale_listings add column if not exists buy_order_id uuid;
create index if not exists resale_listings_book_idx on public.resale_listings(ticket_type_id, status, price, listed_at);

-- the old timed auctions end here: open ones are withdrawn (kept, not deleted) and their tickets go back to their owners
update public.tickets set status = 'valid'
where status = 'listed' and id in (select ticket_id from public.resale_listings where status = 'open' and price is null);
update public.resale_listings set status = 'cancelled', closed_at = now() where status = 'open' and price is null;

-- the "buy" side of the book
create table if not exists public.resale_orders (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  ticket_type_id uuid not null references public.ticket_types(id) on delete cascade,
  buyer_token text not null,
  buyer_account uuid,
  buyer_name text not null,
  buyer_dob date,
  max_price int not null check (max_price > 0),
  qty int not null check (qty between 1 and 10),
  filled int not null default 0,
  status text not null default 'open' check (status in ('open', 'filled', 'cancelled', 'expired')),
  close_reason text,
  card_last4 text,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists resale_orders_book_idx on public.resale_orders(ticket_type_id, status, max_price desc, created_at);
create index if not exists resale_orders_buyer_idx on public.resale_orders(buyer_token, created_at);
create index if not exists tickets_type_idx on public.tickets(ticket_type_id);
alter table public.resale_orders enable row level security;

-- ================================================================ helpers
-- the category's official price: its current price or the highest price a ticket of it was ever sold at officially
create or replace function public._resale_ref(p_type uuid)
returns int language sql stable security definer set search_path = public as $$
  select greatest(t.price, coalesce((select max(k.face_value) from public.tickets k where k.ticket_type_id = t.id), 0))
  from public.ticket_types t where t.id = p_type
$$;

create or replace function public._resale_cap(p_type uuid)
returns int language sql stable security definer set search_path = public as $$
  select floor(public._resale_ref(t.id) * e.resale_cap_pct / 100.0)::int
  from public.ticket_types t join public.events e on e.id = t.event_id where t.id = p_type
$$;

-- when listings and buy orders stop: the resale cutoff (2 h before the start), or in 60 days for undated events
create or replace function public._resale_end(e public.events)
returns timestamptz language sql stable as $$
  select coalesce(public._resale_cutoff(e), now() + interval '60 days')
$$;

-- tickets a person holds for an event, plus tickets they are holding at checkout (by phone or by account)
create or replace function public._resale_owned(p_event uuid, p_token text, p_account uuid)
returns int language sql stable security definer set search_path = public as $$
  select ((select count(*) from public.tickets k where k.event_id = p_event
            and (k.owner_token = p_token or (p_account is not null and k.account_id = p_account)))
        + (select coalesce(sum(h.qty), 0) from public.holds h where h.event_id = p_event and h.status = 'active' and h.expires_at > now()
            and (h.token = p_token or (p_account is not null and h.account_id = p_account))))::int
$$;

-- lazy expiry (called from the market, the wallet, the gate and the console). The old auction settlement is gone.
create or replace function public._settle_due()
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.tickets set status = 'valid' where status = 'listed'
    and id in (select ticket_id from public.resale_listings where status = 'open' and ends_at < now());
  update public.resale_listings set status = 'expired', closed_at = now() where status = 'open' and ends_at < now();
  update public.resale_orders set status = 'expired', closed_at = now(), close_reason = 'cutoff' where status = 'open' and ends_at < now();
end $$;

-- one trade: the ticket is reissued to the buyer, the seller is paid minus the fees
create or replace function public._resale_trade(p_listing uuid, p_order uuid, p_price int)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare l public.resale_listings; o public.resale_orders; e public.events; fp numeric(10,2); fo numeric(10,2);
begin
  select * into l from public.resale_listings where id = p_listing;
  select * into o from public.resale_orders where id = p_order;
  select * into e from public.events where id = l.event_id;
  fp := round(p_price * e.fee_platform_pct / 100.0, 2);
  fo := round(p_price * e.fee_org_pct / 100.0, 2);
  update public.resale_listings set status = 'sold', winner_token = o.buyer_token, buy_order_id = o.id, final_price = p_price,
    fee_platform = fp, fee_org = fo, seller_payout = p_price - fp - fo, closed_at = now() where id = l.id;
  -- the old ticket dies: new version + new secret seed, so the seller's QR stops working
  update public.tickets set owner_token = o.buyer_token, holder_name = o.buyer_name, holder_dob = o.buyer_dob, account_id = o.buyer_account,
    version = version + 1, seed = encode(extensions.gen_random_bytes(16), 'hex'), status = 'valid' where id = l.ticket_id;
  update public.resale_orders set filled = filled + 1,
    status = case when filled + 1 >= qty then 'filled' else status end,
    closed_at = case when filled + 1 >= qty then now() else closed_at end where id = o.id;
  return jsonb_build_object('listing_id', l.id, 'order_id', o.id, 'ticket_id', l.ticket_id, 'price', p_price,
    'fee_org', fo, 'fee_platform', fp, 'payout', p_price - fp - fo);
end $$;

-- a new or repriced listing meets the best waiting buy order (highest price, then oldest), at that order's price
create or replace function public._resale_match_listing(p_listing uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.resale_listings; o public.resale_orders; e public.events; cap int;
begin
  select * into l from public.resale_listings where id = p_listing and status = 'open' for update;
  if not found then return null; end if;
  select * into e from public.events where id = l.event_id;
  cap := public._resale_cap(l.ticket_type_id);
  loop
    select * into o from public.resale_orders
      where ticket_type_id = l.ticket_type_id and status = 'open' and max_price >= l.price and ends_at > now()
        and buyer_token <> l.seller_token and (l.seller_account is null or buyer_account is distinct from l.seller_account)
      order by max_price desc, created_at asc limit 1 for update skip locked;
    if not found then return null; end if;
    if public._resale_owned(e.id, o.buyer_token, o.buyer_account) + 1 > e.max_per_person then
      update public.resale_orders set status = 'cancelled', closed_at = now(), close_reason = 'limit' where id = o.id;
      continue;
    end if;
    return public._resale_trade(l.id, o.id, greatest(l.price, least(o.max_price, cap)));
  end loop;
end $$;

-- a new buy order takes the cheapest listings it covers (cheapest, then oldest), at the listing price, until filled
create or replace function public._resale_match_order(p_order uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.resale_orders; l public.resale_listings; e public.events; fills jsonb := '[]'::jsonb;
begin
  loop
    select * into o from public.resale_orders where id = p_order for update;
    if not found or o.status <> 'open' or o.filled >= o.qty then exit; end if;
    select * into e from public.events where id = o.event_id;
    if public._resale_owned(e.id, o.buyer_token, o.buyer_account) + 1 > e.max_per_person then
      update public.resale_orders set status = 'cancelled', closed_at = now(), close_reason = 'limit' where id = o.id;
      exit;
    end if;
    select * into l from public.resale_listings
      where ticket_type_id = o.ticket_type_id and status = 'open' and price <= o.max_price and ends_at > now()
        and seller_token <> o.buyer_token and (o.buyer_account is null or seller_account is distinct from o.buyer_account)
      order by price asc, listed_at asc limit 1 for update skip locked;
    if not found then exit; end if;
    fills := fills || jsonb_build_array(public._resale_trade(l.id, o.id, l.price));
  end loop;
  return fills;
end $$;

-- ================================================================ the market, as fans see it
create or replace function public.resale_book(p_slug text, p_token text default null, p_session text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events; acct uuid; cut timestamptz;
begin
  perform public._settle_due();
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  acct := (public._session_account(p_session)).id;
  cut := public._resale_cutoff(e);
  return jsonb_build_object('ok', true, 'server_now', now(), 'enabled', e.resale_enabled,
    'closed', cut is not null and now() >= cut, 'cutoff', cut, 'cap_pct', e.resale_cap_pct,
    'fee_org_pct', e.fee_org_pct, 'fee_platform_pct', e.fee_platform_pct, 'requires_account', e.requires_account,
    'types', (select coalesce(jsonb_agg(x order by (x->>'sort')::int), '[]'::jsonb) from (
      select jsonb_build_object('id', t.id, 'name', t.name, 'sort', t.sort, 'addon', t.addon,
        'official', public._resale_ref(t.id), 'cap', public._resale_cap(t.id),
        'listed', (select count(*) from public.resale_listings l where l.ticket_type_id = t.id and l.status = 'open' and l.price is not null),
        'mine_listed', (select count(*) from public.resale_listings l where l.ticket_type_id = t.id and l.status = 'open' and l.price is not null
                          and (l.seller_token = p_token or (acct is not null and l.seller_account = acct))),
        'cheapest', (select min(l.price) from public.resale_listings l where l.ticket_type_id = t.id and l.status = 'open'
                       and l.seller_token is distinct from p_token and (acct is null or l.seller_account is distinct from acct)),
        'ladder', (select coalesce(jsonb_agg(jsonb_build_object('price', price, 'n', n) order by price), '[]'::jsonb) from (
            select l.price, count(*) as n from public.resale_listings l where l.ticket_type_id = t.id and l.status = 'open' and l.price is not null
              and l.seller_token is distinct from p_token and (acct is null or l.seller_account is distinct from acct)
            group by l.price order by l.price limit 8) ld),
        'waiting', (select coalesce(sum(o.qty - o.filled), 0) from public.resale_orders o where o.ticket_type_id = t.id and o.status = 'open'
                      and o.buyer_token is distinct from p_token and (acct is null or o.buyer_account is distinct from acct)),
        'best_bid', (select max(o.max_price) from public.resale_orders o where o.ticket_type_id = t.id and o.status = 'open'
                       and o.buyer_token is distinct from p_token and (acct is null or o.buyer_account is distinct from acct)),
        'bids', (select coalesce(jsonb_agg(jsonb_build_object('price', price, 'n', n) order by price desc), '[]'::jsonb) from (
            select o.max_price as price, sum(o.qty - o.filled) as n from public.resale_orders o where o.ticket_type_id = t.id and o.status = 'open'
              and o.buyer_token is distinct from p_token and (acct is null or o.buyer_account is distinct from acct)
            group by o.max_price order by o.max_price desc limit 6) bd),
        'my_orders', (select coalesce(sum(o.qty - o.filled), 0) from public.resale_orders o where o.ticket_type_id = t.id and o.status = 'open'
                        and (o.buyer_token = p_token or (acct is not null and o.buyer_account = acct))),
        'last', (select coalesce(jsonb_agg(final_price order by closed_at desc), '[]'::jsonb) from (
            select l.final_price, l.closed_at from public.resale_listings l where l.ticket_type_id = t.id and l.status = 'sold' and l.price is not null
            order by l.closed_at desc limit 5) ls)) as x
      from public.ticket_types t where t.event_id = e.id) tt));
end $$;

-- ================================================================ sellers
create or replace function public.resale_offer(p_token text, p_ticket uuid, p_price int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tk public.tickets; e public.events; cap int; cut timestamptz; lid uuid; m jsonb;
begin
  perform public._settle_due();
  select * into tk from public.tickets where id = p_ticket and owner_token = p_token for update;
  if not found then return public._err('ticket_not_found'); end if;
  if tk.status <> 'valid' then return public._err('ticket_not_listable'); end if;
  select * into e from public.events where id = tk.event_id;
  if not e.resale_enabled then return public._err('resale_disabled'); end if;
  cut := public._resale_cutoff(e);
  if cut is not null and now() >= cut - interval '1 minute' then return public._err('resale_closed'); end if;
  cap := public._resale_cap(tk.ticket_type_id);
  if p_price is null or p_price < 1 or p_price > cap then return public._err('price_out_of_range', jsonb_build_object('cap', cap)); end if;
  insert into public.resale_listings(ticket_id, event_id, ticket_type_id, seller_token, seller_account, min_price, price, cap_price, ends_at, listed_at)
    values (tk.id, tk.event_id, tk.ticket_type_id, p_token, tk.account_id, p_price, p_price, cap, public._resale_end(e), now())
    returning id into lid;
  update public.tickets set status = 'listed' where id = tk.id;
  m := public._resale_match_listing(lid);
  if m is not null then return jsonb_build_object('ok', true, 'listing_id', lid, 'sold', true) || m; end if;
  return jsonb_build_object('ok', true, 'listing_id', lid, 'sold', false, 'price', p_price, 'cap', cap,
    'ends_at', (select ends_at from public.resale_listings where id = lid));
end $$;

create or replace function public.resale_reprice(p_token text, p_listing uuid, p_price int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.resale_listings; cap int; m jsonb;
begin
  perform public._settle_due();
  select * into l from public.resale_listings where id = p_listing and seller_token = p_token for update;
  if not found or l.status <> 'open' or l.price is null then return public._err('listing_closed'); end if;
  cap := public._resale_cap(l.ticket_type_id);
  if p_price is null or p_price < 1 or p_price > cap then return public._err('price_out_of_range', jsonb_build_object('cap', cap)); end if;
  -- a new price is a new place in line: time priority restarts
  update public.resale_listings set price = p_price, min_price = p_price, listed_at = now() where id = l.id;
  m := public._resale_match_listing(l.id);
  if m is not null then return jsonb_build_object('ok', true, 'listing_id', l.id, 'sold', true) || m; end if;
  return jsonb_build_object('ok', true, 'listing_id', l.id, 'sold', false, 'price', p_price, 'cap', cap);
end $$;

create or replace function public.resale_withdraw(p_token text, p_listing uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.resale_listings;
begin
  select * into l from public.resale_listings where id = p_listing and seller_token = p_token for update;
  if not found or l.status <> 'open' then return public._err('listing_closed'); end if;
  update public.resale_listings set status = 'cancelled', closed_at = now() where id = l.id;
  update public.tickets set status = 'valid' where id = l.ticket_id and status = 'listed';
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ buyers (front door / service role: Turnstile, limits, accounts)
create or replace function public.fd_resale_order(p_slug text, p_type uuid, p_max int, p_qty int, p_name text, p_dob text, p_card text,
                                                  p_now boolean, p_token text, p_session text, p_ip text, p_turnstile text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events; t public.ticket_types; a public.accounts; cfg jsonb; iph text; neth text; cap int; cut timestamptz;
  digits text; dob date; nm text; pending int; oid uuid; fills jsonb; o public.resale_orders;
begin
  perform public._settle_due();
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  select * into t from public.ticket_types where id = p_type and event_id = e.id;
  if not found then return public._err('type_not_found'); end if;
  if not e.resale_enabled then return public._err('resale_disabled'); end if;
  cut := public._resale_cutoff(e);
  if cut is not null and now() >= cut - interval '1 minute' then return public._err('resale_closed'); end if;
  a := public._session_account(p_session);
  if e.requires_account and a.id is null then return public._err('account_required'); end if;
  iph := public._iphash(p_ip); neth := public._nethash(p_ip);
  if public._rate('ro:ip:' || iph, 60) > 20 then
    insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'rate_limit', neth);
    return public._err('rate_limited');
  end if;
  cfg := public._bot_cfg();
  if p_turnstile = 'fail' or (p_turnstile = 'missing' and (cfg->>'strict')::boolean) then
    insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'turnstile_failed', neth);
    return public._err('bot_check_failed');
  end if;
  if p_token is null or length(p_token) < 16 then return public._err('bot_check_failed'); end if;
  nm := trim(coalesce(p_name, ''));
  if length(nm) < 2 then return public._err('name_required'); end if;
  if nullif(trim(coalesce(p_dob, '')), '') is not null then
    begin dob := trim(p_dob)::date; exception when others then return public._err('dob_invalid'); end;
    if dob < date '1900-01-01' or dob > current_date then return public._err('dob_invalid'); end if;
  end if;
  digits := regexp_replace(coalesce(p_card, ''), '\D', '', 'g');
  if length(digits) < 12 or length(digits) > 19 then return public._err('card_invalid'); end if;
  if right(digits, 4) = '0002' then return public._err('card_declined'); end if;
  cap := public._resale_cap(t.id);
  if p_max is null or p_max < 1 or p_max > cap then return public._err('price_out_of_range', jsonb_build_object('cap', cap)); end if;
  if p_qty is null or p_qty < 1 or p_qty > e.max_per_person then return public._err('qty_limit', jsonb_build_object('max', e.max_per_person)); end if;
  -- the per-person limit counts tickets held, tickets at checkout and tickets already asked for in waiting orders
  select coalesce(sum(qty - filled), 0) into pending from public.resale_orders
    where event_id = e.id and status = 'open' and (buyer_token = p_token or (a.id is not null and buyer_account = a.id));
  if public._resale_owned(e.id, p_token, a.id) + pending + p_qty > e.max_per_person then
    return public._err('limit_reached', jsonb_build_object('max', e.max_per_person));
  end if;
  insert into public.resale_orders(event_id, ticket_type_id, buyer_token, buyer_account, buyer_name, buyer_dob, max_price, qty, card_last4, ends_at)
    values (e.id, t.id, p_token, a.id, nm, dob, p_max, p_qty, right(digits, 4), public._resale_end(e)) returning id into oid;
  fills := public._resale_match_order(oid);
  select * into o from public.resale_orders where id = oid;
  -- "buy now": whatever was not filled straight away is dropped instead of waiting
  if p_now and o.status = 'open' then
    update public.resale_orders set status = 'cancelled', closed_at = now(), close_reason = case when o.filled = 0 then 'not_filled' else 'partly_filled' end
      where id = oid;
    o.status := 'cancelled';
  end if;
  return jsonb_build_object('ok', true, 'order_id', oid, 'status', o.status, 'qty', o.qty, 'filled', o.filled,
    'fills', (select coalesce(jsonb_agg(f->'price'), '[]'::jsonb) from jsonb_array_elements(fills) f),
    'cheapest_now', (select min(l.price) from public.resale_listings l where l.ticket_type_id = t.id and l.status = 'open'
                       and l.seller_token <> p_token and (a.id is null or l.seller_account is distinct from a.id)));
end $$;

create or replace function public.resale_order_cancel(p_token text, p_order uuid, p_session text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.resale_orders; acct uuid;
begin
  acct := (public._session_account(p_session)).id;
  select * into o from public.resale_orders where id = p_order
    and (buyer_token = p_token or (acct is not null and buyer_account = acct)) for update;
  if not found or o.status <> 'open' then return public._err('order_closed'); end if;
  update public.resale_orders set status = 'cancelled', closed_at = now(), close_reason = 'buyer' where id = o.id;
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ wallet: listing on each ticket, plus the fan's buy orders
create or replace function public.my_tickets(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public._settle_due();
  return jsonb_build_object('ok', true, 'server_now', now(),
    'tickets', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', tk.id, 'serial', tk.serial, 'seed', tk.seed, 'version', tk.version, 'status', tk.status,
      'holder', tk.holder_name, 'dob', tk.holder_dob, 'face_value', tk.face_value, 'type', tt.name, 'type_id', tt.id,
      'checked_in_at', tk.checked_in_at,
      'event', jsonb_build_object('slug', e.slug, 'name', e.name, 'venue', e.venue, 'starts_at', e.starts_at,
        'ends_at', e.ends_at, 'kind', e.kind, 'accent', e.accent, 'resale_enabled', e.resale_enabled,
        'resale_cap_pct', e.resale_cap_pct, 'fee_platform_pct', e.fee_platform_pct, 'fee_org_pct', e.fee_org_pct),
      'listing', (select jsonb_build_object('id', l.id, 'price', l.price, 'cap', l.cap_price, 'listed_at', l.listed_at, 'ends_at', l.ends_at)
                  from public.resale_listings l where l.ticket_id = tk.id and l.status = 'open' and l.price is not null limit 1)
    ) order by tk.created_at desc), '[]'::jsonb)
    from public.tickets tk join public.ticket_types tt on tt.id = tk.ticket_type_id
    join public.events e on e.id = tk.event_id where tk.owner_token = p_token),
    'sold', (select coalesce(jsonb_agg(jsonb_build_object(
      'serial', tk.serial, 'type', tt.name, 'event', e.name, 'final_price', l.final_price,
      'fee_platform', l.fee_platform, 'fee_org', l.fee_org, 'seller_payout', l.seller_payout, 'closed_at', l.closed_at
    ) order by l.closed_at desc), '[]'::jsonb)
    from public.resale_listings l join public.tickets tk on tk.id = l.ticket_id
    join public.ticket_types tt on tt.id = tk.ticket_type_id join public.events e on e.id = l.event_id
    where l.seller_token = p_token and l.status = 'sold'),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'event', e.name, 'slug', e.slug, 'type', tt.name, 'max_price', o.max_price, 'qty', o.qty, 'filled', o.filled,
      'status', o.status, 'reason', o.close_reason, 'created_at', o.created_at
    ) order by o.created_at desc), '[]'::jsonb)
    from public.resale_orders o join public.ticket_types tt on tt.id = o.ticket_type_id join public.events e on e.id = o.event_id
    where o.buyer_token = p_token and (o.status = 'open' or (o.status = 'filled' and o.closed_at > now() - interval '7 days')))
  );
end $$;

-- ================================================================ organizer console
create or replace function public.console_resale(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'gate' then
    perform public._audit(s.name, s.role, 'Încercare acces revânzare', null, 'denied');
    return public._err('permission_denied');
  end if;
  perform public._settle_due();
  return jsonb_build_object('ok', true, 'events', (select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) from (
    select jsonb_build_object('slug', e.slug, 'name', e.name, 'enabled', e.resale_enabled, 'cap_pct', e.resale_cap_pct,
      'fee_org_pct', e.fee_org_pct, 'fee_platform_pct', e.fee_platform_pct,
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
    from public.events e where not e.is_loadtest) ev));
end $$;

create or replace function public.console_resale_settings(p_session text, p_slug text, p_enabled boolean, p_cap_pct int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; nl int := 0; no int := 0;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  if s.role not in ('owner', 'manager') then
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

-- ================================================================ permissions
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
  public.botlab_report(text, jsonb), public.botlab_results()
to anon, authenticated;
grant execute on function
  public.agent_check(text),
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
