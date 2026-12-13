-- Bot protection, Phase B: verified fan accounts (email code + passkeys) and Verified Fan registration with a lottery.
-- Big events (requires_account) sell only to signed-in fans; with registration_required, only to fans invited by the draw.
-- Small events keep guest checkout. One person = one account (canonical email) = one queue place and one ticket limit,
-- whatever the number of phones or browsers.
-- Safe to re-run. No table holding data is dropped or truncated.

-- ================================================================ tables
create table if not exists public.accounts (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  email_canon text not null unique,          -- lowercased, +tag removed, Gmail dots removed: one inbox = one account
  ip_hash text,
  net_hash text,
  created_at timestamptz not null default now()
);
create index if not exists accounts_net_idx on public.accounts(net_hash, created_at);

create table if not exists public.account_codes (
  id uuid primary key default gen_random_uuid(),
  email_canon text not null,
  email text not null,
  code_hash text not null,                   -- the code itself is never stored
  device_token text,
  ip_hash text,
  net_hash text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempts int not null default 0,
  used_at timestamptz
);
create index if not exists account_codes_email_idx on public.account_codes(email_canon, created_at);

create table if not exists public.account_sessions (
  token_hash text primary key,               -- only a hash of the session token is stored
  account_id uuid not null references public.accounts(id) on delete cascade,
  device_token text,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  revoked_at timestamptz
);
create index if not exists account_sessions_device_idx on public.account_sessions(device_token);

create table if not exists public.passkeys (
  id text primary key,                       -- credential id (base64url)
  account_id uuid not null references public.accounts(id) on delete cascade,
  public_key text not null,                  -- COSE public key (base64url); no secret ever leaves the phone
  counter bigint not null default 0,
  transports text[],
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create table if not exists public.webauthn_challenges (
  id uuid primary key default gen_random_uuid(),
  account_id uuid references public.accounts(id) on delete cascade,
  kind text not null check (kind in ('register', 'login')),
  challenge text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);

create table if not exists public.event_registrations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  risk int not null default 0,
  flags text[] not null default '{}',
  status text not null default 'registered' check (status in ('registered', 'invited', 'not_selected')),
  created_at timestamptz not null default now(),
  invited_at timestamptz,
  unique (event_id, account_id)
);

alter table public.events add column if not exists requires_account boolean not null default false;
alter table public.events add column if not exists registration_required boolean not null default false;
alter table public.events add column if not exists invite_budget int;
alter table public.events add column if not exists draw_every_minutes int not null default 2;
alter table public.events add column if not exists last_draw_at timestamptz;
alter table public.queue_entries add column if not exists account_id uuid;
alter table public.holds add column if not exists account_id uuid;
alter table public.tickets add column if not exists account_id uuid;
create unique index if not exists queue_one_per_account on public.queue_entries(event_id, account_id) where account_id is not null;

alter table public.accounts enable row level security;
alter table public.account_codes enable row level security;
alter table public.account_sessions enable row level security;
alter table public.passkeys enable row level security;
alter table public.webauthn_challenges enable row level security;
alter table public.event_registrations enable row level security;

-- Beach, Please! sells only to verified fans who were invited by the draw. The small NIBIRU nights stay open.
update public.events set requires_account = true, registration_required = true, invite_budget = coalesce(invite_budget, 50000)
where slug = 'beach-please-2027';

-- ================================================================ helpers
create or replace function public._email_canon(p text)
returns text language plpgsql immutable as $$
declare e text := lower(trim(coalesce(p, ''))); l text; d text;
begin
  if length(e) > 200 or e !~ '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$' then return null; end if;
  l := split_part(split_part(e, '@', 1), '+', 1);
  d := split_part(e, '@', 2);
  if d in ('gmail.com', 'googlemail.com') then l := replace(l, '.', ''); d := 'gmail.com'; end if;
  if l = '' then return null; end if;
  return l || '@' || d;
end $$;

-- throwaway inboxes: free to create by the thousand, a classic for account farms
create or replace function public._email_disposable(p_canon text)
returns boolean language sql immutable as $$
  select split_part(p_canon, '@', 2) = any (array[
    'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'sharklasers.com', '10minutemail.com', '10minutemail.net',
    'temp-mail.org', 'tempmail.com', 'tempmail.net', 'tempmailo.com', 'yopmail.com', 'yopmail.net', 'trashmail.com',
    'getnada.com', 'nada.email', 'dispostable.com', 'maildrop.cc', 'mailnesia.com', 'mintemail.com', 'throwawaymail.com',
    'fakeinbox.com', 'emailondeck.com', 'mohmal.com', 'tempail.com', 'burnermail.io', 'mail.tm', 'moakt.com',
    'spamgourmet.com', 'mytemp.email', 'tmpmail.org', 'tmail.ws', 'inboxkitten.com', 'dropmail.me', 'emailfake.com'])
$$;

create or replace function public._session_account(p_session text)
returns public.accounts language plpgsql security definer set search_path = public, extensions as $$
declare a public.accounts; h text;
begin
  if p_session is null or length(p_session) <> 64 then return null; end if;
  h := encode(extensions.digest(p_session, 'sha256'), 'hex');
  select ac.* into a from public.account_sessions s join public.accounts ac on ac.id = s.account_id
    where s.token_hash = h and s.revoked_at is null;
  if found then update public.account_sessions set last_seen = now() where token_hash = h; end if;
  return a;
end $$;

create or replace function public._new_session(p_account uuid, p_device text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare t text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into public.account_sessions(token_hash, account_id, device_token)
    values (encode(extensions.digest(t, 'sha256'), 'hex'), p_account, p_device);
  return t;
end $$;

-- The lottery. Runs when the organizer presses "draw" or lazily every few minutes. Risky registrations are never
-- picked and never told: their status just stays "registered".
create or replace function public._registration_draw(p_event uuid, p_force boolean)
returns int language plpgsql security definer set search_path = public as $$
declare e public.events; remaining int; n int := 0;
begin
  select * into e from public.events where id = p_event;
  if not found or not e.registration_required then return 0; end if;
  if not p_force and e.last_draw_at is not null and e.last_draw_at > now() - make_interval(mins => e.draw_every_minutes) then return 0; end if;
  select * into e from public.events where id = p_event for update;
  if not p_force and e.last_draw_at is not null and e.last_draw_at > now() - make_interval(mins => e.draw_every_minutes) then return 0; end if;
  remaining := greatest(coalesce(e.invite_budget, 0) - (select count(*) from public.event_registrations where event_id = e.id and status = 'invited'), 0);
  with pick as (
    select id from public.event_registrations where event_id = e.id and status = 'registered' and risk < 60
    order by random() limit remaining
  )
  update public.event_registrations r set status = 'invited', invited_at = now() from pick where r.id = pick.id;
  get diagnostics n = row_count;
  if remaining - n <= 0 then
    update public.event_registrations set status = 'not_selected' where event_id = e.id and status = 'registered' and risk < 60;
  end if;
  update public.events set last_draw_at = now() where id = e.id;
  return n;
end $$;

-- the account rules for an event: signed in when required, invited when registration is required
create or replace function public._account_gate(e public.events, p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.accounts; st text;
begin
  a := public._session_account(p_session);
  if e.requires_account and a.id is null then return public._err('account_required'); end if;
  if e.registration_required then
    perform public._registration_draw(e.id, false);
    select status into st from public.event_registrations where event_id = e.id and account_id = a.id;
    if st is distinct from 'invited' then return public._err('not_invited'); end if;
  end if;
  return jsonb_build_object('ok', true, 'account_id', a.id);
end $$;

-- ================================================================ email sign-in (front door / service role)
create or replace function public.fd_email_start(p_email text, p_device text, p_ip text, p_turnstile text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare canon text; iph text; neth text; code text;
begin
  canon := public._email_canon(p_email);
  if canon is null then return public._err('email_invalid'); end if;
  iph := public._iphash(p_ip); neth := public._nethash(p_ip);
  if p_turnstile = 'fail' then
    insert into public.bot_blocks(reason, net_hash) values ('turnstile_failed', neth);
    return public._err('bot_check_failed');
  end if;
  if public._rate('em:' || canon, 900) > 3 or public._rate('emip:' || iph, 3600) > 10 or public._rate('emnet:' || neth, 3600) > 40 then
    insert into public.bot_blocks(reason, net_hash) values ('email_rate_limit', neth);
    return public._err('rate_limited');
  end if;
  code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  update public.account_codes set used_at = now() where email_canon = canon and used_at is null;
  insert into public.account_codes(email_canon, email, code_hash, device_token, ip_hash, net_hash, expires_at)
    values (canon, lower(trim(p_email)), encode(extensions.digest((select value from public.settings where key = 'ip_salt') || ':' || canon || ':' || code, 'sha256'), 'hex'),
            p_device, iph, neth, now() + interval '10 minutes');
  -- the plain code goes back only to the Edge Function, which emails it and never returns it to the browser
  return jsonb_build_object('ok', true, 'email', lower(trim(p_email)), 'code', code);
end $$;

create or replace function public.fd_email_verify(p_email text, p_code text, p_device text, p_ip text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare canon text; c public.account_codes; a public.accounts; isnew boolean := false;
begin
  canon := public._email_canon(p_email);
  if canon is null then return public._err('email_invalid'); end if;
  select * into c from public.account_codes where email_canon = canon and used_at is null and expires_at > now()
    order by created_at desc limit 1 for update;
  if not found then return public._err('code_expired'); end if;
  update public.account_codes set attempts = attempts + 1 where id = c.id;
  if c.attempts >= 5 then
    update public.account_codes set used_at = now() where id = c.id;
    return public._err('code_expired');
  end if;
  if coalesce(p_code, '') !~ '^[0-9]{6}$' or encode(extensions.digest((select value from public.settings where key = 'ip_salt') || ':' || canon || ':' || p_code, 'sha256'), 'hex') <> c.code_hash then
    return public._err('code_wrong');
  end if;
  update public.account_codes set used_at = now() where id = c.id;
  select * into a from public.accounts where email_canon = canon;
  if not found then
    insert into public.accounts(email, email_canon, ip_hash, net_hash) values (c.email, canon, public._iphash(p_ip), public._nethash(p_ip))
    returning * into a;
    isnew := true;
  end if;
  return jsonb_build_object('ok', true, 'session', public._new_session(a.id, p_device), 'email', a.email, 'new', isnew);
end $$;

-- ================================================================ passkeys (the Edge Function verifies the WebAuthn signatures)
create or replace function public.fd_webauthn_begin(p_session text, p_kind text, p_challenge text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.accounts; cid uuid;
begin
  if p_kind not in ('register', 'login') or coalesce(length(p_challenge), 0) < 16 then return public._err('bad_request'); end if;
  if p_kind = 'register' then
    a := public._session_account(p_session);
    if a.id is null then return public._err('account_required'); end if;
  end if;
  insert into public.webauthn_challenges(account_id, kind, challenge, expires_at)
    values (a.id, p_kind, p_challenge, now() + interval '5 minutes') returning id into cid;
  return jsonb_build_object('ok', true, 'id', cid, 'account_id', a.id, 'email', a.email,
    'exclude', (select coalesce(jsonb_agg(id), '[]'::jsonb) from public.passkeys where account_id = a.id));
end $$;

create or replace function public.fd_webauthn_take(p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.webauthn_challenges;
begin
  if p_id is null or p_id !~ '^[0-9a-f-]{36}$' then return public._err('challenge_invalid'); end if;
  select * into c from public.webauthn_challenges where id = p_id::uuid for update;
  if not found or c.used_at is not null or c.expires_at < now() then return public._err('challenge_invalid'); end if;
  update public.webauthn_challenges set used_at = now() where id = c.id;
  return jsonb_build_object('ok', true, 'challenge', c.challenge, 'kind', c.kind, 'account_id', c.account_id);
end $$;

create or replace function public.fd_passkey_save(p_account uuid, p_cred_id text, p_public_key text, p_counter bigint, p_transports text[])
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.passkeys where account_id = p_account) >= 10 then return public._err('too_many_passkeys'); end if;
  insert into public.passkeys(id, account_id, public_key, counter, transports) values (p_cred_id, p_account, p_public_key, coalesce(p_counter, 0), p_transports)
  on conflict (id) do nothing;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.fd_passkey_lookup(p_cred_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.passkeys;
begin
  select * into k from public.passkeys where id = p_cred_id;
  if not found then return public._err('passkey_unknown'); end if;
  return jsonb_build_object('ok', true, 'account_id', k.account_id, 'public_key', k.public_key, 'counter', k.counter, 'transports', k.transports);
end $$;

create or replace function public.fd_passkey_login(p_cred_id text, p_counter bigint, p_device text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.passkeys; a public.accounts;
begin
  select * into k from public.passkeys where id = p_cred_id for update;
  if not found then return public._err('passkey_unknown'); end if;
  update public.passkeys set counter = greatest(counter, coalesce(p_counter, 0)), last_used_at = now() where id = k.id;
  select * into a from public.accounts where id = k.account_id;
  return jsonb_build_object('ok', true, 'session', public._new_session(a.id, p_device), 'email', a.email);
end $$;

-- ================================================================ Verified Fan registration
create or replace function public.fd_register(p_session text, p_slug text, p_device text, p_ip text, p_signals jsonb, p_turnstile text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events; a public.accounts; risk int := 0; why text[] := '{}'; n int; sr jsonb; st text;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  if not e.registration_required then return public._err('registration_closed'); end if;
  a := public._session_account(p_session);
  if a.id is null then return public._err('account_required'); end if;
  select status into st from public.event_registrations where event_id = e.id and account_id = a.id;
  if found then return public.registration_status(p_session, p_slug); end if;
  if p_turnstile = 'fail' then
    insert into public.bot_blocks(event_id, reason, net_hash) values (e.id, 'turnstile_failed', public._nethash(p_ip));
    return public._err('bot_check_failed');
  elsif p_turnstile = 'missing' then
    risk := risk + 60; why := why || 'turnstile_missing'::text;
  end if;
  if public._email_disposable(a.email_canon) then risk := risk + 60; why := why || 'disposable_email'::text; end if;
  if a.created_at > now() - interval '10 minutes' then risk := risk + 10; why := why || 'new_account'::text; end if;
  select count(*) into n from public.accounts where net_hash = a.net_hash and created_at > now() - interval '24 hours';
  if n > 15 then risk := risk + 60; why := why || 'many_accounts_network'::text;
  elsif n > 5 then risk := risk + 30; why := why || 'many_accounts_network'::text; end if;
  select count(distinct account_id) into n from public.account_sessions where device_token = p_device;
  if n > 2 then risk := risk + 40; why := why || 'shared_device'::text; end if;
  select count(*) into n from public.bot_blocks where net_hash = public._nethash(p_ip) and at > now() - interval '1 hour';
  if n > 10 then risk := risk + 20; why := why || 'blocked_network'::text; end if;
  sr := public._signal_risk(p_signals);
  risk := risk + (sr->>'score')::int;
  why := why || array(select jsonb_array_elements_text(sr->'why'));
  if exists (select 1 from public.passkeys where account_id = a.id) then risk := risk - 10; end if;
  insert into public.event_registrations(event_id, account_id, risk, flags) values (e.id, a.id, greatest(risk, 0), why)
  on conflict (event_id, account_id) do nothing;
  return public.registration_status(p_session, p_slug);
end $$;

-- What the fan sees. Risky registrations look exactly like ordinary ones waiting for the next draw.
create or replace function public.registration_status(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events; a public.accounts; st text;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  a := public._session_account(p_session);
  if e.registration_required then perform public._registration_draw(e.id, false); select * into e from public.events where id = e.id; end if;
  if a.id is not null then select status into st from public.event_registrations where event_id = e.id and account_id = a.id; end if;
  return jsonb_build_object('ok', true, 'server_now', now(), 'requires_account', e.requires_account,
    'registration_required', e.registration_required, 'signed_in', a.id is not null, 'email', a.email,
    'status', st, 'next_draw_at', case when e.registration_required then coalesce(e.last_draw_at, now()) + make_interval(mins => e.draw_every_minutes) end);
end $$;

create or replace function public.account_me(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.accounts;
begin
  a := public._session_account(p_session);
  if a.id is null then return public._err('account_required'); end if;
  return jsonb_build_object('ok', true, 'email', a.email, 'created_at', a.created_at,
    'passkeys', (select count(*) from public.passkeys where account_id = a.id),
    'registrations', (select coalesce(jsonb_agg(jsonb_build_object('slug', e.slug, 'name', e.name, 'status', r.status) order by r.created_at desc), '[]'::jsonb)
      from public.event_registrations r join public.events e on e.id = r.event_id where r.account_id = a.id));
end $$;

create or replace function public.account_logout(p_session text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  update public.account_sessions set revoked_at = now()
  where token_hash = encode(extensions.digest(coalesce(p_session, ''), 'sha256'), 'hex') and revoked_at is null;
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ purchase steps with the account rules (front door)
create or replace function public.fd_acct_challenge(p_slug text, p_token text, p_ip text, p_signals jsonb, p_lt text default null, p_session text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events; g jsonb;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  g := public._account_gate(e, p_session);
  if not (g->>'ok')::boolean then return g; end if;
  -- one person, one place in the queue: a second phone on the same account can't queue again
  if g->>'account_id' is not null and exists (select 1 from public.queue_entries
       where event_id = e.id and account_id = (g->>'account_id')::uuid and token <> p_token) then
    return public._err('account_in_queue');
  end if;
  return public.fd_challenge(p_slug, p_token, p_ip, p_signals, p_lt);
end $$;

create or replace function public.fd_acct_join(p_slug text, p_token text, p_challenge text, p_nonce text, p_ip text,
                                               p_signals jsonb, p_turnstile text, p_lt text default null, p_session text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events; g jsonb; r jsonb;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  g := public._account_gate(e, p_session);
  if not (g->>'ok')::boolean then return g; end if;
  if g->>'account_id' is not null and exists (select 1 from public.queue_entries
       where event_id = e.id and account_id = (g->>'account_id')::uuid and token <> p_token) then
    return public._err('account_in_queue');
  end if;
  r := public.fd_join(p_slug, p_token, p_challenge, p_nonce, p_ip, p_signals, p_turnstile, p_lt);
  if (r->>'ok')::boolean and g->>'account_id' is not null then
    update public.queue_entries set account_id = (g->>'account_id')::uuid where event_id = e.id and token = p_token and account_id is null;
  end if;
  return r;
end $$;

create or replace function public.fd_acct_reserve(p_slug text, p_token text, p_type uuid, p_qty int, p_ip text, p_lt text default null, p_session text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.events; g jsonb; r jsonb; acct uuid; owned int;
begin
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  g := public._account_gate(e, p_session);
  if not (g->>'ok')::boolean then return g; end if;
  acct := (g->>'account_id')::uuid;
  if acct is not null then
    -- the per-person limit counts every phone of the account (this phone's current hold is about to be replaced)
    select coalesce(sum(qty), 0) into owned from public.holds
      where account_id = acct and event_id = e.id and status = 'active' and expires_at > now() and token <> p_token;
    owned := owned + (select count(*) from public.tickets where account_id = acct and event_id = e.id);
    if owned + coalesce(p_qty, 0) > e.max_per_person then
      return public._err('limit_reached', jsonb_build_object('max', e.max_per_person, 'owned', owned));
    end if;
  end if;
  r := public.fd_reserve(p_slug, p_token, p_type, p_qty, p_ip, p_lt);
  if (r->>'ok')::boolean and acct is not null then
    update public.holds set account_id = acct where id = (r->>'hold_id')::uuid;
  end if;
  return r;
end $$;

create or replace function public.fd_acct_checkout(p_token text, p_hold uuid, p_name text, p_email text, p_card text, p_dob text,
                                                   p_ip text, p_turnstile text, p_lt text default null, p_session text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; acct uuid;
begin
  select account_id into acct from public.holds where id = p_hold;
  r := public.fd_checkout(p_token, p_hold, p_name, p_email, p_card, p_dob, p_ip, p_turnstile, p_lt);
  if (r->>'ok')::boolean and acct is not null then
    update public.tickets set account_id = acct where order_id = (r->>'order_id')::uuid;
  end if;
  return r;
end $$;

-- ================================================================ organizer console
create or replace function public.console_registrations(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role = 'gate' then
    perform public._audit(s.name, s.role, 'Încercare acces înscrieri', null, 'denied');
    return public._err('permission_denied');
  end if;
  return jsonb_build_object('ok', true, 'server_now', now(), 'events', (select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) from (
    select jsonb_build_object('slug', e.slug, 'name', e.name, 'budget', e.invite_budget, 'every', e.draw_every_minutes,
      'last_draw_at', e.last_draw_at, 'next_draw_at', coalesce(e.last_draw_at, now()) + make_interval(mins => e.draw_every_minutes),
      'registered', (select count(*) from public.event_registrations r where r.event_id = e.id),
      'waiting', (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'registered' and r.risk < 60),
      'invited', (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'invited'),
      'not_selected', (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'not_selected'),
      'flagged', (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'registered' and r.risk >= 60),
      'flags', (select coalesce(jsonb_agg(jsonb_build_object('flag', f, 'n', n) order by n desc), '[]'::jsonb) from (
         select f, count(*) as n from public.event_registrations r, unnest(r.flags) f where r.event_id = e.id group by f) ff)) as x
    from public.events e where e.registration_required) t));
end $$;

create or replace function public.console_registration_draw(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; n int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found then return public._err('event_not_found'); end if;
  if s.role not in ('owner', 'manager') then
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
  if s.role not in ('owner', 'manager') then
    perform public._audit(s.name, s.role, 'Încercare modificare număr invitații', e.name, 'denied');
    return public._err('permission_denied');
  end if;
  if p_budget is null or p_budget < 0 or p_budget > 1000000 then return public._err('bad_request'); end if;
  update public.events set invite_budget = p_budget where id = e.id;
  perform public._audit(s.name, s.role, 'Număr invitații modificat', e.name || ': ' || coalesce(e.invite_budget::text, '—') || ' → ' || p_budget, 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ permissions
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.public_home(), public.public_event(text), public.queue_status(text, text), public.release_hold(text, uuid),
  public.resale_list(text, uuid, int, int), public.resale_market(text, text),
  public.resale_accept(text, uuid), public.resale_cancel(text, uuid), public.my_tickets(text),
  public.staff_login(text), public.console_overview(text), public.console_update_price(text, uuid, int),
  public.console_audit(text), public.console_team(text), public.console_invite(text, text, text),
  public.console_publish_event(text, jsonb), public.gate_manifest(text, text), public.gate_sync(text, jsonb),
  public.console_bot_stats(text), public.console_bot_settings(text, jsonb),
  public.console_registrations(text), public.console_registration_draw(text, text), public.console_registration_settings(text, text, int),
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
  public.fd_bid(text, uuid, int, text, text, text, text),
  public.fd_acct_challenge(text, text, text, jsonb, text, text),
  public.fd_acct_join(text, text, text, text, text, jsonb, text, text, text),
  public.fd_acct_reserve(text, text, uuid, int, text, text, text),
  public.fd_acct_checkout(text, uuid, text, text, text, text, text, text, text, text),
  public.fd_email_start(text, text, text, text), public.fd_email_verify(text, text, text, text),
  public.fd_webauthn_begin(text, text, text), public.fd_webauthn_take(text),
  public.fd_passkey_save(uuid, text, text, bigint, text[]), public.fd_passkey_lookup(text), public.fd_passkey_login(text, bigint, text),
  public.fd_register(text, text, text, text, jsonb, text)
to service_role;

notify pgrst, 'reload schema';
