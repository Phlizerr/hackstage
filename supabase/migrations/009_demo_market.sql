-- New Horizon · 009: the demo market. Simulated fans, so the site can be shown with real-looking traffic.
-- Off until someone runs deliver/demo-start.sql (demo_seed + a pg_cron job calling demo_tick every 30 seconds).
-- Everything it creates is marked: tokens start with 'demo-fan-', accounts end in '@demo.example'.
-- demo_clear() removes all of it and leaves real fans' data alone.
-- Simulated fans go through the same matching, caps, fees, per-person limits and ticket reissue as real fans.
-- Safe to re-run. No table holding data is dropped or truncated.

create sequence if not exists public.demo_serial_seq;

-- ================================================================ who the simulated fans are
create or replace function public._demo_token(i int)
returns text language sql immutable as $$ select 'demo-fan-' || lpad(i::text, 7, '0') $$;

create or replace function public._demo_name(i int)
returns text language sql immutable as $$
  select (array['Ana','Andrei','Ioana','Mihai','Maria','Alexandru','Elena','Ștefan','Cristina','Vlad',
                'Diana','Radu','Alexandra','Bogdan','Andreea','Tudor','Raluca','Matei','Bianca','Florin',
                'Irina','Paul','Larisa','Cosmin','Teodora','Gabriel','Sorina','Darius','Roxana','Sergiu',
                'Adina','Victor','Oana','Rareș','Iulia','Lucian','Simona','Horia','Daria','Emil'])[1 + i % 40]
    || ' ' ||
         (array['Popescu','Ionescu','Popa','Dumitrescu','Stan','Stoica','Gheorghe','Rusu','Munteanu','Manea',
                'Constantin','Șerban','Moldovan','Lazăr','Ciobanu','Marin','Tănase','Florea','Barbu','Nistor',
                'Dinu','Mocanu','Ilie','Toma','Ene','Neagu','Preda','Cristea','Voicu','Avram',
                'Oprea','Sandu','Ursu','Lupu','Badea','Diaconu','Pavel','Rădulescu','Crăciun','Manole'])[1 + (i / 40 + i * 7) % 40]
$$;

create or replace function public._demo_dob(i int)
returns date language sql immutable as $$ select date '1976-01-01' + ((i * 7919) % 11000) $$;   -- born 1976–2006

-- big events sell only to signed-in fans: a simulated fan gets an account there too
create or replace function public._demo_account(i int)
returns uuid language plpgsql security definer set search_path = public as $$
declare aid uuid; em text := 'fan' || i || '@demo.example';
begin
  select id into aid from public.accounts where email_canon = em;
  if aid is null then
    insert into public.accounts(email, email_canon, created_at) values (em, em, now() - make_interval(days => 3 + i % 20))
      on conflict (email_canon) do nothing;
    select id into aid from public.accounts where email_canon = em;
  end if;
  return aid;
end $$;

-- a simulated fan who bought at an invitation-only event was invited by the draw first
create or replace function public._demo_invite(p_event uuid, p_account uuid, p_at timestamptz)
returns void language sql security definer set search_path = public as $$
  insert into public.event_registrations as er (event_id, account_id, risk, flags, status, created_at, invited_at)
  values (p_event, p_account, 0, '{}', 'invited', p_at - interval '2 days', p_at - interval '20 minutes')
  on conflict (event_id, account_id) do update set status = 'invited', invited_at = coalesce(er.invited_at, excluded.invited_at)
$$;

-- which events have simulated fans, how busy each one is, and at most how many fan-to-fan sales a day it makes
create or replace function public._demo_events()
returns table(slug text, weight numeric, daily_trades int) language sql immutable as $$
  values ('beach-please-2027'::text, 0.50::numeric, 100), ('sunset-session', 0.30, 40), ('berarie-live', 0.10, 15),
         ('stand-up-the-fool', 0.06, 10), ('silent-disco-promenada', 0.04, 6)
$$;

-- how much of each category the simulated fans buy officially (stand-up: sold out, so resale is the only way in)
create or replace function public._demo_target(p_slug text, p_sort int)
returns numeric language sql immutable as $$
  select (case p_slug
    when 'beach-please-2027' then (array[0.035, 0.04, 0.06, 0.06, 0.08, 0.10, 0.08])[1 + least(greatest(p_sort, 0), 6)]
    when 'sunset-session' then (array[0.78, 0.86, 0.90])[1 + least(greatest(p_sort, 0), 2)]
    when 'berarie-live' then (array[0.55, 0.80])[1 + least(greatest(p_sort, 0), 1)]
    when 'stand-up-the-fool' then 1.0
    when 'silent-disco-promenada' then 0.62
    else 0 end)::numeric
$$;

-- ================================================================ what a simulated fan can do
-- an official purchase: an order and its tickets, exactly like checkout (serials stay unique: an odd multiplier mod 2^32)
create or replace function public._demo_buy(p_type uuid, p_fan int, p_qty int, p_at timestamptz, p_check boolean default true)
returns int language plpgsql security definer set search_path = public, extensions as $$
declare tt public.ticket_types; ev public.events; tok text := public._demo_token(p_fan); nm text := public._demo_name(p_fan);
  aid uuid; oid uuid; n_in int;
begin
  select * into tt from public.ticket_types where id = p_type for update;
  if not found or p_qty < 1 or tt.sold + tt.held + p_qty > tt.capacity then return 0; end if;
  select * into ev from public.events where id = tt.event_id;
  if p_check and public._resale_owned(ev.id, tok, null) + p_qty > ev.max_per_person then return 0; end if;
  if ev.requires_account then
    aid := public._demo_account(p_fan);
    if ev.registration_required then perform public._demo_invite(ev.id, aid, p_at); end if;
  end if;
  insert into public.orders(event_id, token, buyer_name, total, card_last4, created_at)
    values (ev.id, tok, nm, tt.price * p_qty, '4242', p_at) returning id into oid;
  insert into public.tickets(serial, event_id, order_id, ticket_type_id, face_value, holder_name, holder_dob, owner_token, seed, account_id, created_at)
  select 'NH-' || upper(lpad(to_hex((nextval('public.demo_serial_seq') * 2654435761 + 1013904223) % 4294967296), 8, '0')),
         ev.id, oid, tt.id, tt.price, case when g = 1 then nm else nm || ' · invitat ' || (g - 1) end,
         case when g = 1 then public._demo_dob(p_fan) end, tok, encode(extensions.gen_random_bytes(16), 'hex'), aid, p_at
  from generate_series(1, p_qty) as g
  on conflict (serial) do nothing;
  get diagnostics n_in = row_count;
  update public.ticket_types set sold = sold + n_in where id = tt.id;
  if n_in <> p_qty then update public.orders set total = tt.price * n_in where id = oid; end if;
  return n_in;
end $$;

-- a buy order ("cel mult X €"), matched by the same engine as everyone's; p_now drops what doesn't fill at once
create or replace function public._demo_order(p_type uuid, p_fan int, p_max int, p_qty int, p_now boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tt public.ticket_types; ev public.events; tok text := public._demo_token(p_fan); aid uuid; pending int; oid uuid; fills jsonb;
begin
  select * into tt from public.ticket_types where id = p_type;
  select * into ev from public.events where id = tt.event_id;
  if not ev.resale_enabled or now() >= coalesce(public._resale_cutoff(ev), 'infinity'::timestamptz) - interval '1 minute' then return null; end if;
  if p_max is null or p_max < 1 or p_max > public._resale_cap(tt.id) or p_qty < 1 then return null; end if;
  if ev.requires_account then aid := public._demo_account(p_fan); end if;
  select coalesce(sum(qty - filled), 0) into pending from public.resale_orders
    where event_id = ev.id and status = 'open' and buyer_token = tok;
  if public._resale_owned(ev.id, tok, aid) + pending + p_qty > ev.max_per_person then return null; end if;
  insert into public.resale_orders(event_id, ticket_type_id, buyer_token, buyer_account, buyer_name, buyer_dob, max_price, qty, card_last4, ends_at)
    values (ev.id, tt.id, tok, aid, public._demo_name(p_fan), public._demo_dob(p_fan), p_max, p_qty, '4242', public._resale_end(ev))
    returning id into oid;
  fills := public._resale_match_order(oid);
  if p_now then
    update public.resale_orders set status = 'cancelled', closed_at = now(),
      close_reason = case when filled = 0 then 'not_filled' else 'partly_filled' end
      where id = oid and status = 'open';
  end if;
  return jsonb_build_object('order', oid, 'fills', jsonb_array_length(coalesce(fills, '[]'::jsonb)));
end $$;

-- a simulated fan who may still buy n tickets at this event (the per-person limit counts held + waiting orders)
create or replace function public._demo_free_fan(p_event uuid, p_need int)
returns int language plpgsql security definer set search_path = public as $$
declare ev public.events; i int; tries int;
begin
  select * into ev from public.events where id = p_event;
  for tries in 1..12 loop
    i := 1 + floor(random() * 60000)::int;
    if public._resale_owned(ev.id, public._demo_token(i), (select id from public.accounts where email_canon = 'fan' || i || '@demo.example'))
       + (select coalesce(sum(qty - filled), 0) from public.resale_orders
            where event_id = ev.id and status = 'open' and buyer_token = public._demo_token(i))
       + p_need <= ev.max_per_person then
      return i;
    end if;
  end loop;
  return null;
end $$;

-- a random ticket a simulated fan holds and could sell
create or replace function public._demo_any_ticket(p_type uuid, p_first_owner boolean default false)
returns public.tickets language sql security definer set search_path = public as $$
  select * from public.tickets
  where ticket_type_id = p_type and status = 'valid' and owner_token like 'demo-fan-%' and (not p_first_owner or version = 1)
  order by random() limit 1
$$;

-- ================================================================ seeding: the last ~20 hours of an on-sale, in one go
create or replace function public.demo_seed()
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare d record; ev public.events; tt public.ticket_types; tk public.tickets; fan int; target int; q int; got int;
  t0 timestamptz; win interval; at timestamptz; at2 timestamptz; ref int; cap int; ask int; bid int; p int; b int; i int; heat numeric;
  demo_sold int; n_hist int; n_list int; n_ord int; lid uuid; oid uuid;
  n_orders int := 0; n_tix int := 0; n_trades int := 0; n_open_l int := 0; n_open_o int := 0; n_bp int := 0;
begin
  if exists (select 1 from public.orders where token like 'demo-fan-%') then
    perform public._demo_switch(true);
    return jsonb_build_object('ok', true, 'seeded', false, 'note', 'demo data already there; activity switched on');
  end if;

  -- 1. official sales since the on-sale started (more at the start, like a real on-sale)
  for d in select * from public._demo_events() loop
    select * into ev from public.events where slug = d.slug;
    continue when not found;
    t0 := least(greatest(ev.golive_at, now() - interval '20 hours'), now() - interval '1 hour');
    win := now() - interval '3 minutes' - t0;
    fan := 0;
    for tt in select * from public.ticket_types where event_id = ev.id order by sort, price loop
      target := floor(tt.capacity * public._demo_target(ev.slug, tt.sort))::int - tt.sold - tt.held;
      while target > 0 loop
        q := least(target, ev.max_per_person, (array[1,1,1,1,2,2,2,2,2,3,3,4])[1 + floor(random() * 12)::int]);
        fan := fan + 1;
        got := public._demo_buy(tt.id, fan, q, t0 + win * power(random(), 1.6), false);
        exit when got = 0;
        n_orders := n_orders + 1; n_tix := n_tix + got; target := target - got;
      end loop;
    end loop;
    if ev.registration_required then n_bp := fan; end if;
  end loop;

  -- 2. the invitation draw's other fans: invited but not bought yet, flagged (kept out of the draw), and still waiting.
  --    Kept far below the invite budget, so real people who register are still invited at the next draw.
  select * into ev from public.events where slug = 'beach-please-2027' and registration_required;
  if found and n_bp > 0 then
    for i in 1..greatest(1, round(n_bp * 0.35)::int) loop
      perform public._demo_invite(ev.id, public._demo_account(40000 + i), now() - interval '18 hours' * random());
    end loop;
    insert into public.event_registrations(event_id, account_id, risk, flags, status, created_at)
    select ev.id, public._demo_account(45000 + g), 60 + (g % 4) * 15,
           case g % 5 when 0 then array['disposable_email'] when 1 then array['many_accounts_network']
                      when 2 then array['shared_device', 'new_account'] when 3 then array['turnstile_missing']
                      else array['many_accounts_network', 'blocked_network'] end,
           'registered', ev.golive_at - interval '3 days' * random()
    from generate_series(1, greatest(5, round(n_bp * 0.04)::int)) as g
    on conflict (event_id, account_id) do nothing;
    insert into public.event_registrations(event_id, account_id, risk, flags, status, created_at)
    select ev.id, public._demo_account(48000 + g), (g % 3) * 10, case when g % 4 = 0 then array['new_account'] else '{}'::text[] end,
           'registered', now() - interval '90 minutes' * random()
    from generate_series(1, 150) as g
    on conflict (event_id, account_id) do nothing;
  end if;

  -- 3. the resale market: sales in the last hours, then the open book (sellers above every waiting buyer)
  for d in select * from public._demo_events() loop
    select * into ev from public.events where slug = d.slug;
    continue when not found or not ev.resale_enabled;
    for tt in select * from public.ticket_types where event_id = ev.id order by sort, price loop
      select count(*) into demo_sold from public.tickets where ticket_type_id = tt.id and owner_token like 'demo-fan-%';
      continue when demo_sold < 2;
      ref := public._resale_ref(tt.id); cap := public._resale_cap(tt.id);
      heat := case when tt.sold + tt.held >= tt.capacity then 3 else 1 end;   -- sold out: busier and pricier
      n_hist := least(40, greatest(3, round(demo_sold * 0.01 * heat)::int));
      n_list := least(8, greatest(2, round(demo_sold * 0.004 * heat)::int));
      n_ord := least(5, greatest(1, round(demo_sold * 0.002 * heat)::int));

      for i in 1..n_hist loop
        tk := public._demo_any_ticket(tt.id, true);
        exit when tk.id is null;
        -- some time after it was bought, more often recently
        continue when tk.created_at > now() - interval '25 minutes';
        at := tk.created_at + interval '20 minutes' + (now() - interval '3 minutes' - tk.created_at - interval '20 minutes') * power(random(), 0.6);
        at2 := at - interval '1 minute' * (5 + random() * 115);
        p := least(cap, greatest(1, round(ref * (case when heat > 1 then 1.12 + random() * 0.36 else 0.97 + random() * 0.30 end))::int));
        b := public._demo_free_fan(ev.id, 1);
        exit when b is null;
        insert into public.resale_listings(ticket_id, event_id, ticket_type_id, seller_token, seller_account, min_price, price, cap_price, ends_at, listed_at, created_at)
          values (tk.id, ev.id, tt.id, tk.owner_token, tk.account_id, p, p, cap, public._resale_end(ev), at2, at2)
          returning id into lid;
        update public.tickets set status = 'listed' where id = tk.id;
        insert into public.resale_orders(event_id, ticket_type_id, buyer_token, buyer_account, buyer_name, buyer_dob, max_price, qty, card_last4, ends_at, created_at)
          values (ev.id, tt.id, public._demo_token(b), case when ev.requires_account then public._demo_account(b) end,
                  public._demo_name(b), public._demo_dob(b), p, 1, '4242', public._resale_end(ev), at)
          returning id into oid;
        perform public._resale_trade(lid, oid, p);
        update public.resale_listings set closed_at = at where id = lid;
        update public.resale_orders set closed_at = at where id = oid;
        n_trades := n_trades + 1;
      end loop;

      select min(price) into ask from public.resale_listings where ticket_type_id = tt.id and status = 'open' and price is not null;
      select max(max_price) into bid from public.resale_orders where ticket_type_id = tt.id and status = 'open';
      for i in 1..n_ord loop
        p := round(ref * (case when heat > 1 then 1.06 else 0.97 end - 0.03 * (i - 1) - random() * 0.02))::int;
        if ask is not null and p >= ask then p := ask - 1; end if;
        p := least(p, cap);
        exit when p < 1;
        q := case when random() < 0.2 then 2 else 1 end;
        b := public._demo_free_fan(ev.id, q);
        exit when b is null;
        insert into public.resale_orders(event_id, ticket_type_id, buyer_token, buyer_account, buyer_name, buyer_dob, max_price, qty, card_last4, ends_at, created_at)
          values (ev.id, tt.id, public._demo_token(b), case when ev.requires_account then public._demo_account(b) end,
                  public._demo_name(b), public._demo_dob(b), p, q, '4242', public._resale_end(ev), now() - interval '6 hours' * random());
        bid := greatest(coalesce(bid, 0), p);
        n_open_o := n_open_o + 1;
      end loop;
      for i in 1..n_list loop
        tk := public._demo_any_ticket(tt.id);
        exit when tk.id is null;
        p := round(ref * (case when heat > 1 then 1.15 else 1.02 end + 0.05 * (i - 1) + random() * 0.04))::int;
        if bid is not null and p <= bid then p := bid + 1; end if;
        exit when p > cap;
        at := now() - interval '8 hours' * random();
        insert into public.resale_listings(ticket_id, event_id, ticket_type_id, seller_token, seller_account, min_price, price, cap_price, ends_at, listed_at, created_at)
          values (tk.id, ev.id, tt.id, tk.owner_token, tk.account_id, p, p, cap, public._resale_end(ev), at, at);
        update public.tickets set status = 'listed' where id = tk.id;
        n_open_l := n_open_l + 1;
      end loop;
    end loop;
  end loop;

  perform public._demo_switch(true);
  return jsonb_build_object('ok', true, 'seeded', true, 'orders', n_orders, 'tickets', n_tix, 'trades', n_trades,
    'open_listings', n_open_l, 'open_orders', n_open_o);
end $$;

-- on/off. Switching on restarts the clock for answering real fans: only what they list or ask for from now on is answered.
create or replace function public._demo_switch(p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.settings(key, value) values ('demo', case when p_on then 'on' else 'off' end)
    on conflict (key) do update set value = excluded.value;
  if p_on then
    insert into public.settings(key, value) values ('demo_since', now()::text) on conflict (key) do update set value = excluded.value;
  end if;
end $$;

-- ================================================================ the market keeps moving (pg_cron, every 30 seconds)
-- Real fans first: a real listing finds a simulated buyer within minutes (later when priced high), and a real buy order
-- at a sensible price finds a simulated seller. Buyers still take the cheapest ticket first and sellers still serve the
-- highest order first, so the engine's rules hold: the simulated fans just keep coming until the real fan is served.
create or replace function public._demo_answer(p_since timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare lr record; orr record; did jsonb := '[]'::jsonb; ref int; wait_s numeric; b int; i int; x jsonb; tk public.tickets; st text;
begin
  for lr in select rl.* from public.resale_listings rl join public.events ev on ev.id = rl.event_id
            where rl.status = 'open' and rl.price is not null and rl.seller_token not like 'demo-fan-%' and rl.listed_at >= p_since
              and ev.slug in (select de.slug from public._demo_events() de)
            order by rl.listed_at limit 3 loop
    ref := public._resale_ref(lr.ticket_type_id);
    wait_s := 75 + greatest(0, lr.price::numeric / greatest(ref, 1) - 1) * 900;   -- official price: ~1–2 min; 1,5 × official: ~9 min
    continue when now() - lr.listed_at < make_interval(secs => wait_s);
    st := 'open';
    for i in 1..20 loop
      b := public._demo_free_fan(lr.event_id, 1);
      exit when b is null;
      x := public._demo_order(lr.ticket_type_id, b, lr.price, 1, true);
      select status into st from public.resale_listings where id = lr.id;
      exit when st <> 'open';
    end loop;
    did := did || jsonb_build_array(jsonb_build_object('real_listing', lr.id, 'now', st));
  end loop;

  for orr in select ro.* from public.resale_orders ro join public.events ev on ev.id = ro.event_id
             where ro.status = 'open' and ro.buyer_token not like 'demo-fan-%' and ro.created_at >= p_since
               and ev.slug in (select de.slug from public._demo_events() de)
             order by ro.created_at limit 3 loop
    ref := public._resale_ref(orr.ticket_type_id);
    continue when orr.max_price < ceil(ref * 0.8);                     -- nobody sells that cheap: it keeps waiting
    wait_s := 75 + greatest(0, 1 - orr.max_price::numeric / greatest(ref, 1)) * 900;
    continue when now() - orr.created_at < make_interval(secs => wait_s);
    st := 'open';
    for i in 1..12 loop
      tk := public._demo_any_ticket(orr.ticket_type_id);
      if tk.id is null then
        b := public._demo_free_fan(orr.event_id, 1);
        exit when b is null or public._demo_buy(orr.ticket_type_id, b, 1, now()) = 0;
        select * into tk from public.tickets where ticket_type_id = orr.ticket_type_id and status = 'valid'
          and owner_token = public._demo_token(b) limit 1;
      end if;
      x := public.resale_offer(tk.owner_token, tk.id, orr.max_price);
      select status into st from public.resale_orders where id = orr.id;
      exit when st <> 'open';
    end loop;
    did := did || jsonb_build_array(jsonb_build_object('real_order', orr.id, 'now', st));
  end loop;
  return did;
end $$;

-- one ordinary market move somewhere: a new listing, a new buy order, a quick purchase, a price cut or some tidying
create or replace function public._demo_move()
returns jsonb language plpgsql security definer set search_path = public as $$
declare d record; ev public.events; tt public.ticket_types; tk public.tickets; lr public.resale_listings; orr public.resale_orders;
  ref int; cap int; ask int; bid int; n_l int; n_o int; n_today int; act text; p int; b int; q int; r numeric; instant boolean; x jsonb;
begin
  select de.* into d from public._demo_events() de join public.events e2 on e2.slug = de.slug
    where e2.resale_enabled and (public._resale_cutoff(e2) is null or now() < public._resale_cutoff(e2) - interval '5 minutes')
    order by -ln(1 - random()) / de.weight::float8 limit 1;
  if not found then return null; end if;
  select * into ev from public.events where slug = d.slug;
  select * into tt from public.ticket_types where event_id = ev.id and sold > 0 order by -ln(1 - random()) / sold::float8 limit 1;
  if not found then return null; end if;
  ref := public._resale_ref(tt.id); cap := public._resale_cap(tt.id);
  select min(price) into ask from public.resale_listings where ticket_type_id = tt.id and status = 'open' and price is not null;
  select max(max_price) into bid from public.resale_orders where ticket_type_id = tt.id and status = 'open';
  select count(*) into n_l from public.resale_listings where ticket_type_id = tt.id and status = 'open' and seller_token like 'demo-fan-%';
  select count(*) into n_o from public.resale_orders where ticket_type_id = tt.id and status = 'open' and buyer_token like 'demo-fan-%';
  select count(*) into n_today from public.resale_listings where event_id = ev.id and status = 'sold' and closed_at > now() - interval '24 hours';
  r := random();
  act := case
    when n_l < 2 then 'list'
    when n_o < 1 then 'order'
    when r < 0.05 and tt.sold + tt.held < floor(tt.capacity * public._demo_target(ev.slug, tt.sort)) then 'primary'
    when r < 0.30 and n_l < 8 then 'list'
    when r < 0.50 and n_o < 5 then 'order'
    when r < 0.70 then 'buy'
    when r < 0.85 then 'reprice'
    else 'tidy' end;
  if act = 'buy' and (ask is null or n_today >= d.daily_trades) then act := case when n_l < 8 then 'list' else 'tidy' end; end if;

  if act = 'list' then
    tk := public._demo_any_ticket(tt.id);
    if tk.id is null then
      b := public._demo_free_fan(ev.id, 1);
      if b is null or public._demo_buy(tt.id, b, 1, now()) = 0 then return null; end if;
      select * into tk from public.tickets where ticket_type_id = tt.id and status = 'valid' and owner_token = public._demo_token(b) limit 1;
    end if;
    p := case when ask is null then round(ref * (1.0 + random() * 0.3))::int else ask + floor(random() * 7)::int - 1 end;
    p := greatest(p, ceil(ref * 0.9)::int);
    instant := bid is not null and n_today < d.daily_trades and random() < 0.2;
    if instant then p := bid; elsif bid is not null and p <= bid then p := bid + 1; end if;
    p := least(p, cap);
    x := public.resale_offer(tk.owner_token, tk.id, p);
  elsif act = 'order' then
    p := case when bid is null then round(ref * (0.85 + random() * 0.15))::int else bid + floor(random() * 6)::int - 3 end;
    if ask is not null and p >= ask then p := ask - 1; end if;
    p := least(p, cap);
    if p < 1 then return null; end if;
    q := case when random() < 0.2 then 2 else 1 end;
    b := public._demo_free_fan(ev.id, q);
    if b is null then return null; end if;
    x := public._demo_order(tt.id, b, p, q, false);
  elsif act = 'buy' then
    b := public._demo_free_fan(ev.id, 1);
    if b is null then return null; end if;
    p := ask;
    x := public._demo_order(tt.id, b, ask, 1, true);
  elsif act = 'reprice' then
    select * into lr from public.resale_listings where ticket_type_id = tt.id and status = 'open' and seller_token like 'demo-fan-%'
      order by listed_at limit 1;
    if not found then return null; end if;
    p := lr.price - 1 - floor(random() * 3)::int;
    if p < ceil(ref * 0.9) or (bid is not null and p <= bid and n_today >= d.daily_trades) then
      act := 'withdraw'; x := public.resale_withdraw(lr.seller_token, lr.id);
    else
      x := public.resale_reprice(lr.seller_token, lr.id, p);
    end if;
  elsif act = 'tidy' then
    if n_l > 3 then
      select * into lr from public.resale_listings where ticket_type_id = tt.id and status = 'open' and seller_token like 'demo-fan-%'
        and listed_at < now() - interval '40 minutes' order by listed_at limit 1;
      if found then act := 'withdraw'; x := public.resale_withdraw(lr.seller_token, lr.id); end if;
    end if;
    if x is null and n_o > 2 then
      select * into orr from public.resale_orders where ticket_type_id = tt.id and status = 'open' and buyer_token like 'demo-fan-%'
        and created_at < now() - interval '40 minutes' order by created_at limit 1;
      if found then act := 'cancel'; x := public.resale_order_cancel(orr.buyer_token, orr.id, null); end if;
    end if;
    if x is null then return null; end if;
  elsif act = 'primary' then
    q := 1 + floor(random() * 3)::int;
    b := public._demo_free_fan(ev.id, q);
    if b is null then return null; end if;
    x := jsonb_build_object('bought', public._demo_buy(tt.id, b, q, now()));
  end if;
  return jsonb_build_object('event', ev.slug, 'type', tt.name, 'act', act, 'price', p, 'result', x);
end $$;

create or replace function public.demo_tick(p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare since timestamptz; did jsonb := '[]'::jsonb; h int; x jsonb;
begin
  if (select value from public.settings where key = 'demo') is distinct from 'on' then
    return jsonb_build_object('ok', true, 'on', false);
  end if;
  if not pg_try_advisory_xact_lock(7200901) then return jsonb_build_object('ok', true, 'busy', true); end if;
  perform public._settle_due();
  since := coalesce((select value from public.settings where key = 'demo_since')::timestamptz, now());
  did := did || public._demo_answer(since);
  -- busier by day than at night (Romania: UTC+2 in winter, close enough in summer)
  h := (extract(hour from now() at time zone 'UTC')::int + 2) % 24;
  if p_force or random() < (case when h between 9 and 23 then 0.85 when h between 7 and 8 then 0.5 else 0.15 end) then
    x := public._demo_move();
    if x is not null then did := did || jsonb_build_array(x); end if;
  end if;
  insert into public.settings(key, value) values ('demo_last_tick', now()::text) on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('ok', true, 'did', did);
exception when others then
  insert into public.settings(key, value) values ('demo_last_error', now()::text || ' · ' || sqlerrm)
    on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ================================================================ removing it: every simulated fan and everything they touched
-- Real fans keep their tickets, listings and orders. A trade between a real fan and a simulated one disappears with it.
create or replace function public.demo_clear()
returns jsonb language plpgsql security definer set search_path = public as $$
declare n_tix int; n_ord int; n_lst int; n_ro int; n_acc int;
begin
  perform public._demo_switch(false);
  -- a real fan's ticket that came from a simulated fan's order stays: unhook it from that order first
  update public.tickets set order_id = null
    where order_id in (select id from public.orders where token like 'demo-fan-%') and owner_token not like 'demo-fan-%';
  update public.ticket_types tt set sold = greatest(0, tt.sold - x.n)
    from (select ticket_type_id, count(*) as n from public.tickets where owner_token like 'demo-fan-%' group by ticket_type_id) x
    where tt.id = x.ticket_type_id;
  delete from public.tickets where owner_token like 'demo-fan-%';
  get diagnostics n_tix = row_count;
  delete from public.resale_listings where seller_token like 'demo-fan-%';
  get diagnostics n_lst = row_count;
  delete from public.resale_orders where buyer_token like 'demo-fan-%';
  get diagnostics n_ro = row_count;
  delete from public.orders where token like 'demo-fan-%';
  get diagnostics n_ord = row_count;
  delete from public.event_registrations where account_id in (select id from public.accounts where email_canon like '%@demo.example');
  delete from public.accounts where email_canon like '%@demo.example';
  get diagnostics n_acc = row_count;
  delete from public.settings where key in ('demo', 'demo_since', 'demo_last_tick', 'demo_last_error');
  return jsonb_build_object('ok', true, 'tickets', n_tix, 'orders', n_ord, 'listings', n_lst, 'buy_orders', n_ro, 'accounts', n_acc);
end $$;

-- ================================================================ what the site and the console can see
create or replace function public.demo_info()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'on', coalesce((select value from public.settings where key = 'demo') = 'on', false))
$$;

create or replace function public.console_demo(p_session text, p_on boolean default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'gate' then return public._err('permission_denied'); end if;
  if not exists (select 1 from public.settings where key = 'demo') then return jsonb_build_object('ok', true, 'seeded', false); end if;
  if p_on is not null then
    if s.role not in ('owner', 'manager') then
      perform public._audit(s.name, s.role, 'Încercare activitate demo', case when p_on then 'pornire' else 'oprire' end, 'denied');
      return public._err('permission_denied');
    end if;
    perform public._demo_switch(p_on);
    perform public._audit(s.name, s.role, 'Activitate demo', case when p_on then 'pornită' else 'oprită' end, 'allowed');
  end if;
  return jsonb_build_object('ok', true, 'seeded', true,
    'on', (select value from public.settings where key = 'demo') = 'on',
    'last_tick', (select value from public.settings where key = 'demo_last_tick')::timestamptz,
    'fans', (select count(distinct owner_token) from public.tickets where owner_token like 'demo-fan-%'),
    'tickets', (select count(*) from public.tickets where owner_token like 'demo-fan-%'),
    'trades_24h', (select count(*) from public.resale_listings where status = 'sold' and closed_at > now() - interval '24 hours'
                     and (seller_token like 'demo-fan-%' or winner_token like 'demo-fan-%')),
    'with_real_fans', (select count(*) from public.resale_listings where status = 'sold'
                     and ((seller_token like 'demo-fan-%') <> (winner_token like 'demo-fan-%'))));
end $$;

-- ================================================================ permissions (same lists as 008, plus demo_info and console_demo)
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
  public.demo_info(), public.console_demo(text, boolean)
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
