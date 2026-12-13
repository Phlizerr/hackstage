-- Bot protection, Phase A.
-- Every purchase step now goes through one front door: the `onsale` Edge Function, which calls the fd_* functions
-- below with the service role. The browser can no longer call queue_join / reserve / checkout / resale_bid directly.
-- Layers: one-time server puzzles, device registration with per-network limits, rate limits, Turnstile (verified in the
-- Edge Function), browser and behaviour signals, a risk score (allow / harder puzzle / back of the queue / block),
-- hold-farming limits, and organizer kill switches. Bots are never told which layer caught them.
-- Raw IP addresses are never stored: only salted hashes of the address and of its network (/24 or /48).
-- Safe to re-run. No table holding data is dropped or truncated.

-- ================================================================ tables
create table if not exists public.devices (
  token text primary key,
  ip_hash text not null,
  net_hash text not null,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index if not exists devices_net_idx on public.devices(net_hash, created_at);

create table if not exists public.bot_challenges (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  token text not null,
  salt text not null,
  difficulty int not null,
  risk_server int not null default 0,      -- network and device facts known when the puzzle was issued
  ip_hash text not null,
  net_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists bot_challenges_event_idx on public.bot_challenges(event_id, created_at);
create index if not exists bot_challenges_ip_idx on public.bot_challenges(ip_hash, used_at);

create table if not exists public.rate_hits (
  key text not null,
  bucket timestamptz not null,
  n int not null default 0,
  primary key (key, bucket)
);

create table if not exists public.botlab_runs (
  id bigserial primary key,
  at timestamptz not null default now(),
  summary jsonb not null
);

alter table public.queue_entries add column if not exists demoted boolean not null default false;
alter table public.queue_entries add column if not exists risk int not null default 0;
alter table public.bot_blocks add column if not exists net_hash text;
alter table public.bot_blocks add column if not exists detail text;

alter table public.devices enable row level security;
alter table public.bot_challenges enable row level security;
alter table public.rate_hits enable row level security;
alter table public.botlab_runs enable row level security;

insert into public.settings(key, value) values ('ip_salt', encode(extensions.gen_random_bytes(16), 'hex'))
on conflict (key) do nothing;

-- ================================================================ helpers
create or replace function public._iphash(p_ip text)
returns text language sql stable security definer set search_path = public, extensions as $$
  select left(encode(extensions.digest((select value from public.settings where key = 'ip_salt') || '|' || coalesce(p_ip, '?'), 'sha256'), 'hex'), 16)
$$;

-- the network an address belongs to: /24 for IPv4, /48 for IPv6 (one home, office or small provider block)
create or replace function public._nethash(p_ip text)
returns text language sql stable security definer set search_path = public, extensions as $$
  select public._iphash('net|' || case
    when p_ip is null then '?'
    when position(':' in p_ip) > 0 then array_to_string((string_to_array(p_ip, ':'))[1:3], ':')
    else regexp_replace(p_ip, '\.[0-9]+$', '') end)
$$;

-- fixed-window counter; returns the count including this hit
create or replace function public._rate(p_key text, p_window_secs int)
returns int language plpgsql security definer set search_path = public as $$
declare b timestamptz; n int;
begin
  b := to_timestamp(floor(extract(epoch from now()) / p_window_secs) * p_window_secs);
  insert into public.rate_hits(key, bucket, n) values (p_key, b, 1)
  on conflict (key, bucket) do update set n = public.rate_hits.n + 1
  returning public.rate_hits.n into n;
  if random() < 0.01 then delete from public.rate_hits where bucket < now() - interval '2 hours'; end if;
  return n;
end $$;

create or replace function public._bot_cfg()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('paused', false, 'strict', false, 'demote_at', 60, 'block_at', 85)
    || coalesce((select value::jsonb from public.settings where key = 'bot'), '{}'::jsonb)
$$;

create or replace function public._lt_ok(p_lt text, e public.events)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_lt is not null and e.is_loadtest and p_lt = (select value from public.settings where key = 'loadtest_key'), false)
$$;

-- Browser and behaviour signals sent by the page. A custom script can forge them, which is why they are only
-- one input: the server-side facts (network, device age, solve speed, Turnstile) weigh as much.
create or replace function public._signal_risk(s jsonb)
returns jsonb language plpgsql immutable as $$
declare score int := 0; why text[] := '{}'; age bigint; inter bigint;
  num constant text := '^[0-9]{1,12}$';
begin
  if s is null or jsonb_typeof(s) <> 'object' or s = '{}'::jsonb then
    return jsonb_build_object('score', 40, 'why', to_jsonb(array['no_signals']));
  end if;
  if s->>'wd' = 'true' then score := score + 60; why := why || 'webdriver'::text; end if;
  if s->>'hl' = 'true' then score := score + 60; why := why || 'headless'::text; end if;
  age := case when s->>'age' ~ num then (s->>'age')::bigint end;
  if age is null or age < 1500 then score := score + 20; why := why || 'too_fast'::text; end if;
  inter := (case when s->>'ptr' ~ num then (s->>'ptr')::bigint else 0 end) + (case when s->>'keys' ~ num then (s->>'keys')::bigint else 0 end)
         + (case when s->>'touch' ~ num then (s->>'touch')::bigint else 0 end) + (case when s->>'scroll' ~ num then (s->>'scroll')::bigint else 0 end);
  if inter = 0 then score := score + 25; why := why || 'no_interaction'::text; end if;
  if s->>'langs' = '0' then score := score + 10; why := why || 'no_languages'::text; end if;
  return jsonb_build_object('score', score, 'why', to_jsonb(why));
end $$;

-- How far back a demoted (suspicious) entry is placed: behind roughly everyone who could still buy.
create or replace function public._demote_penalty(e public.events)
returns bigint language sql stable security definer set search_path = public as $$
  select greatest(2000, (select coalesce(sum(capacity), 0) from public.ticket_types t where t.event_id = e.id and not t.addon)
                        / greatest(e.max_per_person, 1))::bigint
$$;

-- The random draw now puts demoted entries behind everyone else (silently: their screen looks like a long queue).
create or replace function public._ensure_shuffled(p_event uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare e public.events; n bigint; pen bigint;
begin
  select * into e from public.events where id = p_event;
  if e.shuffled or now() < e.golive_at then return; end if;
  select * into e from public.events where id = p_event for update;
  if e.shuffled then return; end if;
  pen := public._demote_penalty(e);
  with r as (
    select id, demoted, row_number() over (order by demoted, random()) as rn
    from public.queue_entries where event_id = p_event and pre_golive
  )
  update public.queue_entries q set position = r.rn + case when r.demoted then pen else 0 end from r where q.id = r.id;
  select count(*) into n from public.queue_entries where event_id = p_event and pre_golive and not demoted;
  update public.events set shuffled = true, next_pos = n where id = p_event;
end $$;

-- ================================================================ front door (service role only)
create or replace function public.fd_challenge(p_slug text, p_token text, p_ip text, p_signals jsonb, p_lt text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e public.events; cfg jsonb; lt boolean; iph text; neth text; known boolean; risk int := 0; n int; diff int;
  cid uuid; salt text;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  lt := public._lt_ok(p_lt, e);
  cfg := public._bot_cfg();
  if (cfg->>'paused')::boolean and not lt then return public._err('sale_paused'); end if;
  iph := public._iphash(p_ip); neth := public._nethash(p_ip);
  if p_token is null or length(p_token) < 16 or length(p_token) > 128 or p_token !~ '^[A-Za-z0-9_-]+$' then
    insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'invalid_token', neth);
    return public._err('bot_check_failed');
  end if;
  if not lt and (public._rate('ch:ip:' || iph, 60) > 20 or public._rate('ch:net:' || neth, 60) > 120) then
    insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'rate_limit', neth);
    return public._err('rate_limited');
  end if;
  -- device registration: many new identities from one network is the signature of an identity farm
  known := exists (select 1 from public.devices where token = p_token);
  if not known then
    if not lt then
      select count(*) into n from public.devices where net_hash = neth and created_at > now() - interval '1 hour';
      if n >= 60 then
        insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'device_farm', neth);
        return public._err('rate_limited');
      end if;
    end if;
    insert into public.devices(token, ip_hash, net_hash) values (p_token, iph, neth) on conflict (token) do nothing;
  else
    update public.devices set last_seen = now() where token = p_token;
  end if;
  if not lt then
    select count(*) into n from public.devices where net_hash = neth and created_at > now() - interval '1 hour';
    if n > 40 then risk := risk + 40; elsif n > 15 then risk := risk + 20; end if;
    select count(*) into n from public.bot_challenges where event_id = e.id and ip_hash = iph and used_at > now() - interval '10 minutes';
    if n > 15 then risk := risk + 40; elsif n > 5 then risk := risk + 20; end if;
    if not known then risk := risk + 5; end if;
  end if;
  -- the puzzle gets harder for risky callers and in strict mode
  diff := e.pow_difficulty;
  if not lt then
    if risk + ((public._signal_risk(p_signals))->>'score')::int >= 30 then diff := diff + 1; end if;
    if (cfg->>'strict')::boolean then diff := diff + 1; end if;
  end if;
  diff := least(diff, 6);
  salt := encode(extensions.gen_random_bytes(12), 'hex');
  insert into public.bot_challenges(event_id, token, salt, difficulty, risk_server, ip_hash, net_hash, expires_at)
    values (e.id, p_token, salt, diff, risk, iph, neth, now() + interval '2 minutes') returning id into cid;
  return jsonb_build_object('ok', true, 'challenge_id', cid, 'salt', salt, 'difficulty', diff, 'server_now', now());
end $$;

create or replace function public.fd_join(p_slug text, p_token text, p_challenge text, p_nonce text, p_ip text,
                                          p_signals jsonb, p_turnstile text, p_lt text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare e public.events; cfg jsonb; lt boolean; c public.bot_challenges; h text; risk int; why text[] := '{}'; sr jsonb;
  solve_ms numeric; tries numeric; demote_at int; block_at int; demoted boolean; pos bigint; iph text; neth text;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  lt := public._lt_ok(p_lt, e);
  cfg := public._bot_cfg();
  if (cfg->>'paused')::boolean and not lt then return public._err('sale_paused'); end if;
  iph := public._iphash(p_ip); neth := public._nethash(p_ip);
  if not lt and (public._rate('jn:ip:' || iph, 60) > 10 or public._rate('jn:net:' || neth, 60) > 60) then
    insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'rate_limit', neth);
    return public._err('rate_limited');
  end if;
  -- the puzzle must be fresh, issued to this device for this event, and used once
  if p_challenge is null or p_challenge !~ '^[0-9a-f-]{36}$' then
    insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'challenge_invalid', neth);
    return public._err('bot_check_failed');
  end if;
  select * into c from public.bot_challenges where id = p_challenge::uuid for update;
  if not found or c.token <> p_token or c.event_id <> e.id or c.used_at is not null or c.expires_at < now() then
    insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'challenge_invalid', neth);
    return public._err('bot_check_failed');
  end if;
  update public.bot_challenges set used_at = now() where id = c.id;
  h := encode(extensions.digest(c.salt || ':' || p_token || ':' || coalesce(p_nonce, ''), 'sha256'), 'hex');
  if left(h, c.difficulty) <> repeat('0', c.difficulty) then
    insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'proof_of_work_failed', neth);
    return public._err('bot_check_failed');
  end if;
  if exists (select 1 from public.queue_entries where event_id = e.id and token = p_token) then
    return public.queue_status(p_slug, p_token);
  end if;
  risk := 0;
  if not lt then
    risk := c.risk_server;
    sr := public._signal_risk(p_signals);
    risk := risk + (sr->>'score')::int;
    why := array(select jsonb_array_elements_text(sr->'why'));
    -- the page counts tries from 0; a solve far faster than a phone can hash points to a native or GPU solver
    solve_ms := greatest(extract(epoch from (now() - c.created_at)) * 1000, 1);
    tries := case when p_nonce ~ '^[0-9]{1,12}$' then p_nonce::numeric else 1e12 end;
    if tries / solve_ms > 500 then risk := risk + 30; why := why || 'native_solver'::text; end if;
    if p_turnstile = 'fail' then
      insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'turnstile_failed', neth);
      return public._err('bot_check_failed');
    elsif p_turnstile = 'missing' then
      -- with Turnstile on, every real browser on our page brings a token: none at all means the page was skipped
      risk := risk + 60; why := why || 'turnstile_missing'::text;
    end if;
  end if;
  demote_at := (cfg->>'demote_at')::int - case when (cfg->>'strict')::boolean then 15 else 0 end;
  block_at := (cfg->>'block_at')::int - case when (cfg->>'strict')::boolean then 15 else 0 end;
  if risk >= block_at then
    insert into public.bot_blocks(event_id, reason, net_hash, detail) values (e.id, 'risk_block', neth, array_to_string(why, ','));
    return public._err('bot_check_failed');
  end if;
  demoted := risk >= demote_at;
  if now() < e.golive_at then
    insert into public.queue_entries(event_id, token, pre_golive, demoted, risk) values (e.id, p_token, true, demoted, risk)
    on conflict (event_id, token) do nothing;
  else
    perform public._ensure_shuffled(e.id);
    update public.events set next_pos = next_pos + 1 where id = e.id returning next_pos into pos;
    if demoted then pos := pos + public._demote_penalty(e); end if;
    insert into public.queue_entries(event_id, token, pre_golive, position, demoted, risk) values (e.id, p_token, false, pos, demoted, risk)
    on conflict (event_id, token) do nothing;
  end if;
  return public.queue_status(p_slug, p_token);
end $$;

create or replace function public.fd_reserve(p_slug text, p_token text, p_type uuid, p_qty int, p_ip text, p_lt text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events; lt boolean; iph text; neth text; n int; h public.holds; r jsonb; qrisk int; exp timestamptz;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  lt := public._lt_ok(p_lt, e);
  iph := public._iphash(p_ip); neth := public._nethash(p_ip);
  if not lt then
    if public._rate('rs:ip:' || iph, 60) > 30 then
      insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'rate_limit', neth);
      return public._err('rate_limited');
    end if;
    -- hold farming: taking tickets out of stock over and over without paying
    select count(*) into n from public.holds where token = p_token and event_id = e.id
      and status in ('expired', 'cancelled') and created_at > now() - interval '30 minutes';
    if n >= 5 then
      insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'hold_farming', neth);
      return public._err('hold_limit');
    end if;
  end if;
  -- one hold per fan at a time: a new choice replaces the previous hold
  for h in select * from public.holds where token = p_token and event_id = e.id and status = 'active' for update loop
    update public.holds set status = 'cancelled' where id = h.id;
    update public.ticket_types set held = held - h.qty where id = h.ticket_type_id;
  end loop;
  r := public.reserve(p_slug, p_token, p_type, p_qty);
  if (r->>'ok')::boolean and not lt then
    select risk into qrisk from public.queue_entries where event_id = e.id and token = p_token;
    if coalesce(qrisk, 0) >= 40 then
      exp := now() + interval '3 minutes';
      update public.holds set expires_at = exp where id = (r->>'hold_id')::uuid;
      r := r || jsonb_build_object('expires_at', exp);
    end if;
  end if;
  return r;
end $$;

create or replace function public.fd_checkout(p_token text, p_hold uuid, p_name text, p_email text, p_card text, p_dob text,
                                              p_ip text, p_turnstile text, p_lt text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events; lt boolean; iph text; neth text; cfg jsonb;
begin
  select ev.* into e from public.holds h join public.events ev on ev.id = h.event_id where h.id = p_hold;
  if not found then return public._err('hold_not_found'); end if;
  lt := public._lt_ok(p_lt, e);
  cfg := public._bot_cfg();
  iph := public._iphash(p_ip); neth := public._nethash(p_ip);
  if not lt then
    if public._rate('co:ip:' || iph, 60) > 20 then
      insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'rate_limit', neth);
      return public._err('rate_limited');
    end if;
    if p_turnstile = 'fail' or (p_turnstile = 'missing' and (cfg->>'strict')::boolean) then
      insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'turnstile_failed', neth);
      return public._err('bot_check_failed');
    end if;
  end if;
  return public.checkout(p_token, p_hold, p_name, p_email, p_card, p_dob);
end $$;

create or replace function public.fd_bid(p_token text, p_listing uuid, p_amount int, p_name text, p_card text,
                                         p_ip text, p_turnstile text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ev uuid; iph text; neth text; cfg jsonb;
begin
  select event_id into ev from public.resale_listings where id = p_listing;
  cfg := public._bot_cfg();
  iph := public._iphash(p_ip); neth := public._nethash(p_ip);
  if public._rate('bid:ip:' || iph, 60) > 20 then
    insert into public.bot_blocks(event_id, reason, net_hash) values (ev, 'rate_limit', neth);
    return public._err('rate_limited');
  end if;
  if p_turnstile = 'fail' or (p_turnstile = 'missing' and (cfg->>'strict')::boolean) then
    insert into public.bot_blocks(event_id, reason, net_hash) values (ev, 'turnstile_failed', neth);
    return public._err('bot_check_failed');
  end if;
  return public.resale_bid(p_token, p_listing, p_amount, p_name, p_card);
end $$;

-- ================================================================ organizer console
create or replace function public.console_bot_stats(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; since timestamptz := now() - interval '60 minutes';
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'gate' then
    perform public._audit(s.name, s.role, 'Încercare acces protecție boți', null, 'denied');
    return public._err('permission_denied');
  end if;
  return jsonb_build_object('ok', true, 'cfg', public._bot_cfg(), 'since', since,
    'totals', jsonb_build_object(
      'challenges', (select count(*) from public.bot_challenges where created_at > since),
      'solved', (select count(*) from public.bot_challenges where used_at > since),
      'networks', (select count(distinct net_hash) from public.bot_challenges where created_at > since),
      'joined', (select count(*) from public.queue_entries where joined_at > since and not demoted),
      'demoted', (select count(*) from public.queue_entries where joined_at > since and demoted),
      'blocked', (select count(*) from public.bot_blocks where at > since)),
    'events', (select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) from (
      select jsonb_build_object('slug', e.slug, 'name', e.name,
        'joined', (select count(*) from public.queue_entries q where q.event_id = e.id and q.joined_at > since and not q.demoted),
        'demoted', (select count(*) from public.queue_entries q where q.event_id = e.id and q.joined_at > since and q.demoted),
        'blocked', (select count(*) from public.bot_blocks b where b.event_id = e.id and b.at > since)) as x
      from public.events e where not e.is_loadtest and e.listed) t),
    'reasons', (select coalesce(jsonb_agg(jsonb_build_object('reason', reason, 'n', n) order by n desc), '[]'::jsonb)
      from (select reason, count(*) as n from public.bot_blocks where at > since group by reason) r),
    'top_networks', (select coalesce(jsonb_agg(jsonb_build_object('net', left(net_hash, 6), 'n', n) order by n desc), '[]'::jsonb)
      from (select net_hash, count(*) as n from public.bot_blocks where at > since and net_hash is not null
            group by net_hash order by count(*) desc limit 5) r));
end $$;

create or replace function public.console_bot_settings(p_session text, p_cfg jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; cur jsonb; nxt jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role not in ('owner', 'manager') then
    perform public._audit(s.name, s.role, 'Încercare modificare protecție boți', p_cfg::text, 'denied');
    return public._err('permission_denied');
  end if;
  cur := public._bot_cfg();
  nxt := jsonb_build_object(
    'paused', coalesce((p_cfg->>'paused')::boolean, (cur->>'paused')::boolean),
    'strict', coalesce((p_cfg->>'strict')::boolean, (cur->>'strict')::boolean),
    'demote_at', greatest(20, least(100, coalesce((p_cfg->>'demote_at')::int, (cur->>'demote_at')::int))),
    'block_at', greatest(30, least(150, coalesce((p_cfg->>'block_at')::int, (cur->>'block_at')::int))));
  insert into public.settings(key, value) values ('bot', nxt::text) on conflict (key) do update set value = excluded.value;
  perform public._audit(s.name, s.role, 'Setări protecție boți',
    format('pauză: %s · strict: %s · retrogradare de la %s · blocare de la %s',
      case when (nxt->>'paused')::boolean then 'da' else 'nu' end, case when (nxt->>'strict')::boolean then 'da' else 'nu' end,
      nxt->>'demote_at', nxt->>'block_at'), 'allowed');
  return jsonb_build_object('ok', true, 'cfg', nxt);
end $$;

-- ================================================================ bot lab results (same key as the load test)
create or replace function public.botlab_report(p_key text, p_summary jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if p_key is null or p_key <> (select value from public.settings where key = 'loadtest_key') then
    return public._err('bad_key');
  end if;
  insert into public.botlab_runs(summary) values (p_summary);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.botlab_results()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'runs', coalesce(jsonb_agg(jsonb_build_object('at', r.at, 'summary', r.summary) order by r.at desc), '[]'::jsonb))
  from (select * from public.botlab_runs order by at desc limit 3) r
$$;

-- the load-test reset also clears the test event's puzzles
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
  delete from public.bot_challenges where event_id = e.id;
  update public.ticket_types set held = 0, sold = 0 where event_id = e.id;
  update public.events set shuffled = false, next_pos = 0, golive_at = now() + interval '20 seconds' where id = e.id;
  return jsonb_build_object('ok', true, 'golive_at', now() + interval '20 seconds');
end $$;

-- ================================================================ permissions
-- Close everything, then open exactly what the browser needs. Purchase steps are reachable only via the front door.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.public_home(), public.public_event(text), public.queue_status(text, text), public.release_hold(text, uuid),
  public.resale_list(text, uuid, int, int), public.resale_market(text, text),
  public.resale_accept(text, uuid), public.resale_cancel(text, uuid), public.my_tickets(text),
  public.staff_login(text), public.console_overview(text), public.console_update_price(text, uuid, int),
  public.console_audit(text), public.console_team(text), public.console_invite(text, text, text),
  public.console_publish_event(text, jsonb), public.gate_manifest(text, text), public.gate_sync(text, jsonb),
  public.console_bot_stats(text), public.console_bot_settings(text, jsonb),
  public.inventory_audit(text), public.loadtest_report(text, jsonb), public.loadtest_results(), public.loadtest_reset(text),
  public.botlab_report(text, jsonb), public.botlab_results()
to anon, authenticated;
grant execute on function
  public.agent_check(text),
  public.fd_challenge(text, text, text, jsonb, text),
  public.fd_join(text, text, text, text, text, jsonb, text, text),
  public.fd_reserve(text, text, uuid, int, text, text),
  public.fd_checkout(text, uuid, text, text, text, text, text, text, text),
  public.fd_bid(text, uuid, int, text, text, text, text)
to service_role;

notify pgrst, 'reload schema';
