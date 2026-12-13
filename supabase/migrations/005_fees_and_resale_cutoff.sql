-- Resale fees: organizer 4%, platform 1.5%, computed to the cent.
-- Resale closes 2 hours before the event starts, so no ticket can change hands while gates may be offline.
-- Safe to re-run. No table is dropped or truncated.

-- ================================================================ fees to the cent
alter table public.resale_listings alter column fee_platform type numeric(10,2);
alter table public.resale_listings alter column fee_org type numeric(10,2);
alter table public.resale_listings alter column seller_payout type numeric(10,2);

alter table public.events alter column fee_platform_pct set default 1.5;
alter table public.events alter column fee_org_pct set default 4;
update public.events set fee_platform_pct = 1.5, fee_org_pct = 4;

create or replace function public._settle(p_listing uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare l public.resale_listings; b public.resale_bids; e public.events; fp numeric(10,2); fo numeric(10,2);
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
  fp := round(b.amount * e.fee_platform_pct / 100.0, 2);
  fo := round(b.amount * e.fee_org_pct / 100.0, 2);
  update public.resale_listings set status = 'sold', winner_token = b.bidder_token, final_price = b.amount,
    fee_platform = fp, fee_org = fo, seller_payout = b.amount - fp - fo, closed_at = now() where id = l.id;
  -- the old ticket dies: new version + new secret seed, so the seller's QR stops working
  update public.tickets set owner_token = b.bidder_token, holder_name = b.bidder_name, holder_dob = null,
    version = version + 1, seed = encode(extensions.gen_random_bytes(16), 'hex'), status = 'valid' where id = l.ticket_id;
end $$;

-- ================================================================ resale cutoff
-- Resale ends 2 hours before the event starts. Listings can't run past that moment, and none open after it.
create or replace function public._resale_cutoff(e public.events)
returns timestamptz language sql immutable as $$
  select case when e.starts_at is null then null else e.starts_at - interval '2 hours' end
$$;

create or replace function public.resale_list(p_token text, p_ticket uuid, p_min_price int, p_minutes int default 3)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tk public.tickets; e public.events; cap int; lid uuid; cutoff timestamptz; ends timestamptz;
begin
  select * into tk from public.tickets where id = p_ticket and owner_token = p_token for update;
  if not found then return public._err('ticket_not_found'); end if;
  if tk.status <> 'valid' then return public._err('ticket_not_listable'); end if;
  select * into e from public.events where id = tk.event_id;
  cutoff := public._resale_cutoff(e);
  if cutoff is not null and now() >= cutoff - interval '1 minute' then return public._err('resale_closed'); end if;
  cap := floor(tk.face_value * e.resale_cap_pct / 100.0);
  if p_min_price is null or p_min_price < 1 or p_min_price > cap then
    return public._err('price_out_of_range', jsonb_build_object('cap', cap));
  end if;
  ends := now() + make_interval(mins => greatest(1, least(coalesce(p_minutes, 3), 60)));
  if cutoff is not null and ends > cutoff then ends := cutoff; end if;
  insert into public.resale_listings(ticket_id, event_id, seller_token, min_price, cap_price, ends_at)
    values (tk.id, tk.event_id, p_token, p_min_price, cap, ends)
    returning id into lid;
  update public.tickets set status = 'listed' where id = tk.id;
  return jsonb_build_object('ok', true, 'listing_id', lid, 'cap', cap, 'ends_at', ends);
end $$;

-- ================================================================ permissions
revoke execute on function public._resale_cutoff(public.events) from public, anon, authenticated;

notify pgrst, 'reload schema';
