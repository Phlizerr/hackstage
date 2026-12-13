-- UAN vendors and partners (13 Dec 2026, step 8 of the plan, second part). Traders are records, never accounts: who sells on
-- site, on which pitch, on what terms (the pitch's rent and a commission on what they sell), with their papers (the food permit,
-- a fiscal register, insurance) and their staff's credentials through the accreditation office (016). Their takings per day
-- (declared, or from the cashless system's report) give what they owe; finance records what came in. Sponsors: what each one
-- pays in cash and in kind, and what the festival promised them in return (deliverables with a team, an owner, a date and the
-- proof that it was done), so nothing promised is forgotten. Rights: the team marked 'vendors' keeps the traders, the team
-- marked 'partners' the sponsors, whoever runs the edition both; amounts reach them, finance and the owner; everyone on the
-- edition sees the pitches and the deliverables (reading is wide, 035), and a deliverable's owner ticks it.

alter table public.teams drop constraint if exists teams_module_check;
alter table public.teams add constraint teams_module_check check (module is null or module in ('lineup', 'production', 'vendors', 'partners'));

create table if not exists public.pitches (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  area_key text not null,
  code text not null,
  size text,
  power_kw numeric(6,1),
  rent numeric(12,2) not null default 0 check (rent >= 0),
  note text,
  sort int not null default 0,
  unique (event_id, code)
);
create table if not exists public.traders (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  kind text not null default 'food' check (kind in ('food', 'drinks', 'merch', 'services')),
  contact text, phone text, email text, tax_id text,
  status text not null default 'applied' check (status in ('applied', 'accepted', 'contracted', 'on_site', 'settled', 'declined')),
  pitch_id uuid references public.pitches(id) on delete set null,
  rent numeric(12,2) not null default 0 check (rent >= 0),
  commission numeric(5,2) not null default 0 check (commission >= 0 and commission <= 50),
  staff_count int not null default 0 check (staff_count >= 0),
  power_kw numeric(6,1),
  food_permit boolean not null default false, fiscal boolean not null default false, insurance boolean not null default false,
  note text,
  created_by text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index if not exists traders_pitch_once on public.traders(pitch_id) where pitch_id is not null and status <> 'declined';
create table if not exists public.trader_sales (
  trader_id uuid not null references public.traders(id) on delete cascade,
  day date not null,
  amount numeric(12,2) not null check (amount >= 0),
  source text not null default 'declared' check (source in ('declared', 'cashless')),
  by_name text, at timestamptz not null default now(),
  primary key (trader_id, day)
);
create table if not exists public.trader_payments (
  id uuid primary key default gen_random_uuid(),
  trader_id uuid not null references public.traders(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  received_on date not null,
  by_name text, note text, at timestamptz not null default now()
);
create table if not exists public.sponsors (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  tier text,
  cash numeric(12,2) not null default 0 check (cash >= 0),
  in_kind numeric(12,2) not null default 0 check (in_kind >= 0),
  in_kind_note text,
  status text not null default 'talks' check (status in ('talks', 'signed', 'cancelled')),
  owner uuid references public.staff(id) on delete set null,
  contact text, note text,
  created_at timestamptz not null default now()
);
create table if not exists public.sponsor_items (
  id uuid primary key default gen_random_uuid(),
  sponsor_id uuid not null references public.sponsors(id) on delete cascade,
  title text not null,
  kind text not null default 'other' check (kind in ('branding', 'activation', 'digital', 'hospitality', 'tickets', 'other')),
  due_on date,
  team_id uuid references public.teams(id) on delete set null,
  owner uuid references public.staff(id) on delete set null,
  done boolean not null default false, done_at timestamptz, done_by text, proof text,
  sort int not null default 0
);
create table if not exists public.sponsor_payments (
  id uuid primary key default gen_random_uuid(),
  sponsor_id uuid not null references public.sponsors(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  received_on date not null,
  by_name text, at timestamptz not null default now()
);
alter table public.pitches enable row level security;
alter table public.traders enable row level security;
alter table public.trader_sales enable row level security;
alter table public.trader_payments enable row level security;
alter table public.sponsors enable row level security;
alter table public.sponsor_items enable row level security;
alter table public.sponsor_payments enable row level security;

-- ---------------------------------------------------------------- rights
create or replace function public._module_member(s public.staff, p_event uuid, p_module text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.teams t join public.team_members m on m.team_id in (select public._team_tree(t.id))
    where t.event_id = p_event and t.module = p_module and m.staff_id = s.id)
$$;
create or replace function public._vend_edits(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and public._sees_event(s, p_event) and (public._runs_event(s, p_event) or s.role = 'owner' or public._module_member(s, p_event, 'vendors'))
$$;
create or replace function public._partner_edits(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and public._sees_event(s, p_event) and (public._runs_event(s, p_event) or s.role = 'owner' or public._module_member(s, p_event, 'partners'))
$$;
-- the amounts (rent, commission, takings, sponsors' values, payments): who keeps them, finance, the owner
create or replace function public._partner_money(s public.staff, p_event uuid, p_module text)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and public._sees_event(s, p_event) and (s.role in ('owner', 'finance') or public._runs_event(s, p_event) or public._module_member(s, p_event, p_module))
$$;
-- what a trader owes: the rent and the commission on the takings, less what came in
create or replace function public._trader_json(t public.traders, p_money boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'name', t.name, 'kind', t.kind, 'status', t.status, 'contact', t.contact, 'phone', case when p_money then t.phone end,
    'email', case when p_money then t.email end, 'tax_id', t.tax_id, 'pitch', t.pitch_id, 'pitch_code', (select code from public.pitches where id = t.pitch_id),
    'staff_count', t.staff_count, 'power_kw', t.power_kw, 'food_permit', t.food_permit, 'fiscal', t.fiscal, 'insurance', t.insurance, 'note', t.note,
    'ready', t.fiscal and t.insurance and (t.kind not in ('food', 'drinks') or t.food_permit),
    'credentials', (select count(*) from public.credentials k join public.credential_types ct on ct.id = k.type_id
      where k.event_id = t.event_id and ct.key = 'vendor' and k.company = t.name and k.status in ('requested', 'issued')),
    'money', case when p_money then jsonb_build_object('rent', t.rent, 'commission', t.commission,
      'sales', coalesce((select sum(amount) from public.trader_sales where trader_id = t.id), 0),
      'days', (select coalesce(jsonb_agg(jsonb_build_object('day', x.day, 'amount', x.amount, 'source', x.source) order by x.day), '[]'::jsonb) from public.trader_sales x where x.trader_id = t.id),
      'owed', t.rent + round(coalesce((select sum(amount) from public.trader_sales where trader_id = t.id), 0) * t.commission / 100, 2),
      'received', coalesce((select sum(amount) from public.trader_payments where trader_id = t.id), 0)) end)
$$;

-- ---------------------------------------------------------------- traders and pitches
create or replace function public.pitch_set(p_session text, p_slug text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; pid uuid; v_rent numeric; v_kw numeric;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._vend_edits(s, e.id) then return public._err('permission_denied'); end if;
  begin v_rent := coalesce(nullif(p->>'rent', '')::numeric, 0); v_kw := nullif(p->>'power_kw', '')::numeric; exception when others then return public._err('bad_input'); end;
  if length(btrim(coalesce(p->>'code', ''))) < 1 or v_rent < 0 or not exists (select 1 from public.event_areas where event_id = e.id and key = p->>'area') then return public._err('bad_input'); end if;
  if coalesce(p->>'id', '') <> '' then
    update public.pitches set area_key = p->>'area', code = left(btrim(p->>'code'), 20), size = nullif(left(btrim(coalesce(p->>'size', '')), 20), ''), power_kw = v_kw, rent = v_rent,
      note = nullif(left(btrim(coalesce(p->>'note', '')), 200), '') where id::text = p->>'id' and event_id = e.id returning id into pid;
  else
    insert into public.pitches(event_id, area_key, code, size, power_kw, rent, note, sort)
    values (e.id, p->>'area', left(btrim(p->>'code'), 20), nullif(left(btrim(coalesce(p->>'size', '')), 20), ''), v_kw, v_rent, nullif(left(btrim(coalesce(p->>'note', '')), 200), ''),
      (select coalesce(max(sort), 0) + 1 from public.pitches where event_id = e.id)) returning id into pid;
  end if;
  return jsonb_build_object('ok', true, 'id', pid);
exception when unique_violation then return public._err('code_taken');
end $$;

create or replace function public.trader_set(p_session text, p_slug text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; t public.traders; tid uuid; pt public.pitches; v_rent numeric; v_com numeric; v_n int; v_kw numeric; v_st text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._vend_edits(s, e.id) then
    perform public._audit_ev(s.name, s.role, 'Încercare comerciant', e.name, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  if coalesce(p->>'id', '') <> '' then
    select * into t from public.traders where id::text = p->>'id' and event_id = e.id for update;
    if t.id is null then return public._err('not_found'); end if;
  end if;
  if coalesce(p->>'pitch', '') <> '' then
    select * into pt from public.pitches where id::text = p->>'pitch' and event_id = e.id;
    if pt.id is null then return public._err('bad_input'); end if;
  end if;
  begin
    v_rent := coalesce(nullif(p->>'rent', '')::numeric, case when pt.id is not null and (t.id is null or t.pitch_id is distinct from pt.id) then pt.rent end, t.rent, 0);
    v_com := coalesce(nullif(p->>'commission', '')::numeric, t.commission, 0);
    v_n := coalesce(nullif(p->>'staff_count', '')::int, t.staff_count, 0);
    v_kw := coalesce(nullif(p->>'power_kw', '')::numeric, t.power_kw);
  exception when others then return public._err('bad_input'); end;
  v_st := coalesce(nullif(p->>'status', ''), t.status, 'applied');
  if length(btrim(coalesce(p->>'name', t.name, ''))) < 2 or v_com < 0 or v_com > 50 or v_rent < 0 or v_n < 0
     or v_st not in ('applied', 'accepted', 'contracted', 'on_site', 'settled', 'declined') or coalesce(p->>'kind', t.kind, 'food') not in ('food', 'drinks', 'merch', 'services') then
    return public._err('bad_input');
  end if;
  -- on site only with its papers: a fiscal register, insurance, and for food and drinks the food permit
  if v_st = 'on_site' and not (coalesce((p->>'fiscal')::boolean, t.fiscal, false) and coalesce((p->>'insurance')::boolean, t.insurance, false)
      and (coalesce(p->>'kind', t.kind) not in ('food', 'drinks') or coalesce((p->>'food_permit')::boolean, t.food_permit, false))) then
    return public._err('papers_missing');
  end if;
  begin
    if t.id is null then
      insert into public.traders(event_id, name, kind, contact, phone, email, tax_id, status, pitch_id, rent, commission, staff_count, power_kw, food_permit, fiscal, insurance, note, created_by)
      values (e.id, left(btrim(p->>'name'), 120), coalesce(nullif(p->>'kind', ''), 'food'), nullif(left(btrim(coalesce(p->>'contact', '')), 120), ''), nullif(left(btrim(coalesce(p->>'phone', '')), 30), ''),
        nullif(left(btrim(coalesce(p->>'email', '')), 120), ''), nullif(left(btrim(coalesce(p->>'tax_id', '')), 20), ''), v_st, pt.id, v_rent, v_com, v_n, v_kw,
        coalesce((p->>'food_permit')::boolean, false), coalesce((p->>'fiscal')::boolean, false), coalesce((p->>'insurance')::boolean, false), nullif(left(btrim(coalesce(p->>'note', '')), 300), ''), s.name)
      returning id into tid;
      perform public._audit_ev(s.name, s.role, 'Comerciant adăugat', e.name || ': ' || btrim(p->>'name'), 'allowed', e.id);
    else
      update public.traders set name = left(btrim(coalesce(p->>'name', name)), 120), kind = coalesce(nullif(p->>'kind', ''), kind),
        contact = case when p ? 'contact' then nullif(left(btrim(p->>'contact'), 120), '') else contact end, phone = case when p ? 'phone' then nullif(left(btrim(p->>'phone'), 30), '') else phone end,
        email = case when p ? 'email' then nullif(left(btrim(p->>'email'), 120), '') else email end, tax_id = case when p ? 'tax_id' then nullif(left(btrim(p->>'tax_id'), 20), '') else tax_id end,
        status = v_st, pitch_id = case when p ? 'pitch' then pt.id else pitch_id end, rent = v_rent, commission = v_com, staff_count = v_n, power_kw = v_kw,
        food_permit = coalesce((p->>'food_permit')::boolean, food_permit), fiscal = coalesce((p->>'fiscal')::boolean, fiscal), insurance = coalesce((p->>'insurance')::boolean, insurance),
        note = case when p ? 'note' then nullif(left(btrim(p->>'note'), 300), '') else note end, updated_at = now()
      where id = t.id returning id into tid;
      if v_st is distinct from t.status then perform public._audit_ev(s.name, s.role, 'Comerciant', e.name || ': ' || t.name || ' · ' || v_st, 'allowed', e.id); end if;
    end if;
  exception when unique_violation then return public._err('pitch_taken');
  end;
  return jsonb_build_object('ok', true, 'id', tid);
end $$;

-- a day's takings (declared by the trader, or from the cashless system's report)
create or replace function public.trader_sales_set(p_session text, p_trader uuid, p_day date, p_amount numeric, p_source text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.traders;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.traders where id = p_trader;
  if t.id is null or not public._vend_edits(s, t.event_id) then return public._err('permission_denied'); end if;
  if p_day is null or p_amount is null or p_amount < 0 or coalesce(p_source, 'declared') not in ('declared', 'cashless') then return public._err('bad_input'); end if;
  insert into public.trader_sales(trader_id, day, amount, source, by_name) values (t.id, p_day, round(p_amount, 2), coalesce(p_source, 'declared'), split_part(s.name, ' ·', 1))
  on conflict (trader_id, day) do update set amount = excluded.amount, source = excluded.source, by_name = excluded.by_name, at = now();
  return jsonb_build_object('ok', true);
end $$;

-- money that came in from the bank (finance or the owner)
create or replace function public.partner_payment(p_session text, p_kind text, p_id uuid, p_amount numeric, p_on date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; ev uuid; nm text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role not in ('owner', 'finance') then return public._err('permission_denied'); end if;
  if p_amount is null or p_amount <= 0 then return public._err('bad_input'); end if;
  if p_kind = 'trader' then
    select event_id, name into ev, nm from public.traders where id = p_id;
    if ev is null then return public._err('not_found'); end if;
    insert into public.trader_payments(trader_id, amount, received_on, by_name) values (p_id, round(p_amount, 2), coalesce(p_on, current_date), split_part(s.name, ' ·', 1));
  elsif p_kind = 'sponsor' then
    select event_id, name into ev, nm from public.sponsors where id = p_id;
    if ev is null then return public._err('not_found'); end if;
    insert into public.sponsor_payments(sponsor_id, amount, received_on, by_name) values (p_id, round(p_amount, 2), coalesce(p_on, current_date), split_part(s.name, ' ·', 1));
  else return public._err('bad_input'); end if;
  perform public._audit_ev(s.name, s.role, 'Încasare', (select name from public.events where id = ev) || ': ' || nm || ' · ' || public._bud_eur(p_amount), 'allowed', ev);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.trader_credentials(p_session text, p_trader uuid, p_names jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.traders; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into t from public.traders where id = p_trader;
  if t.id is null or not public._vend_edits(s, t.event_id) then return public._err('permission_denied'); end if;
  if t.status not in ('contracted', 'on_site') then return public._err('not_contracted'); end if;
  select * into e from public.events where id = t.event_id;
  return public.console_cred_request(p_session, e.slug, 'vendor', t.name, p_names, 'comercianți');
end $$;

-- ---------------------------------------------------------------- sponsors
create or replace function public.sponsor_set(p_session text, p_slug text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; sp public.sponsors; sid uuid; v_cash numeric; v_kind numeric; v_own uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._partner_edits(s, e.id) then return public._err('permission_denied'); end if;
  if coalesce(p->>'id', '') <> '' then
    select * into sp from public.sponsors where id::text = p->>'id' and event_id = e.id for update;
    if sp.id is null then return public._err('not_found'); end if;
  end if;
  begin v_cash := coalesce(nullif(p->>'cash', '')::numeric, sp.cash, 0); v_kind := coalesce(nullif(p->>'in_kind', '')::numeric, sp.in_kind, 0); v_own := nullif(p->>'owner', '')::uuid;
  exception when others then return public._err('bad_input'); end;
  if length(btrim(coalesce(p->>'name', sp.name, ''))) < 2 or v_cash < 0 or v_kind < 0 or coalesce(p->>'status', sp.status, 'talks') not in ('talks', 'signed', 'cancelled') then return public._err('bad_input'); end if;
  if sp.id is null then
    insert into public.sponsors(event_id, name, tier, cash, in_kind, in_kind_note, status, owner, contact, note)
    values (e.id, left(btrim(p->>'name'), 120), nullif(left(btrim(coalesce(p->>'tier', '')), 40), ''), v_cash, v_kind, nullif(left(btrim(coalesce(p->>'in_kind_note', '')), 200), ''),
      coalesce(nullif(p->>'status', ''), 'talks'), v_own, nullif(left(btrim(coalesce(p->>'contact', '')), 120), ''), nullif(left(btrim(coalesce(p->>'note', '')), 300), ''))
    returning id into sid;
  else
    update public.sponsors set name = left(btrim(coalesce(p->>'name', name)), 120), tier = case when p ? 'tier' then nullif(left(btrim(p->>'tier'), 40), '') else tier end,
      cash = v_cash, in_kind = v_kind, in_kind_note = case when p ? 'in_kind_note' then nullif(left(btrim(p->>'in_kind_note'), 200), '') else in_kind_note end,
      status = coalesce(nullif(p->>'status', ''), status), owner = case when p ? 'owner' then v_own else owner end,
      contact = case when p ? 'contact' then nullif(left(btrim(p->>'contact'), 120), '') else contact end, note = case when p ? 'note' then nullif(left(btrim(p->>'note'), 300), '') else note end
    where id = sp.id returning id into sid;
  end if;
  perform public._audit_ev(s.name, s.role, 'Sponsor', e.name || ': ' || coalesce(p->>'name', sp.name), 'allowed', e.id);
  return jsonb_build_object('ok', true, 'id', sid);
end $$;

create or replace function public.sponsor_item_set(p_session text, p_slug text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; sp public.sponsors; it public.sponsor_items; iid uuid; due date; own uuid; tm uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if coalesce(p->>'id', '') <> '' then select * into it from public.sponsor_items where id::text = p->>'id'; end if;
  select * into sp from public.sponsors where id = coalesce(it.sponsor_id, nullif(p->>'sponsor', '')::uuid) and event_id = e.id;
  if sp.id is null then return public._err('not_found'); end if;
  -- ticking it: its owner, or who keeps the sponsors; anything else: who keeps the sponsors
  if it.id is not null and p ? 'done' and (p - 'id' - 'done' - 'proof') = '{}'::jsonb then
    if not (public._partner_edits(s, e.id) or it.owner = s.id) then return public._err('permission_denied'); end if;
    update public.sponsor_items set done = (p->>'done')::boolean, done_at = case when (p->>'done')::boolean then now() end, done_by = case when (p->>'done')::boolean then split_part(s.name, ' ·', 1) end,
      proof = coalesce(nullif(left(btrim(coalesce(p->>'proof', '')), 300), ''), proof) where id = it.id;
    perform public._audit_ev(s.name, s.role, 'Livrabil sponsor', e.name || ': ' || sp.name || ' · ' || it.title || case when (p->>'done')::boolean then ' · gata' else ' · redeschis' end, 'allowed', e.id);
    return jsonb_build_object('ok', true, 'id', it.id);
  end if;
  if not public._partner_edits(s, e.id) then return public._err('permission_denied'); end if;
  begin due := nullif(p->>'due_on', '')::date; own := nullif(p->>'owner', '')::uuid; tm := nullif(p->>'team', '')::uuid; exception when others then return public._err('bad_input'); end;
  if length(btrim(coalesce(p->>'title', it.title, ''))) < 3 or coalesce(p->>'kind', it.kind, 'other') not in ('branding', 'activation', 'digital', 'hospitality', 'tickets', 'other') then return public._err('bad_input'); end if;
  if tm is not null and not exists (select 1 from public.teams where id = tm and event_id = e.id) then return public._err('bad_input'); end if;
  if it.id is null then
    insert into public.sponsor_items(sponsor_id, title, kind, due_on, team_id, owner, sort)
    values (sp.id, left(btrim(p->>'title'), 200), coalesce(nullif(p->>'kind', ''), 'other'), due, tm, own, (select coalesce(max(sort), 0) + 1 from public.sponsor_items where sponsor_id = sp.id)) returning id into iid;
    if own is not null and own <> s.id then
      perform public._notify(own, 'assignment', 'Promis sponsorului ' || sp.name || ': ' || left(btrim(p->>'title'), 80), e.name || coalesce(' · până pe ' || to_char(due, 'DD.MM.YYYY'), ''), '#/e/' || e.slug || '/sponsori', e.id);
    end if;
  else
    update public.sponsor_items set title = left(btrim(coalesce(p->>'title', title)), 200), kind = coalesce(nullif(p->>'kind', ''), kind), due_on = case when p ? 'due_on' then due else due_on end,
      team_id = case when p ? 'team' then tm else team_id end, owner = case when p ? 'owner' then own else owner end where id = it.id returning id into iid;
  end if;
  return jsonb_build_object('ok', true, 'id', iid);
end $$;

-- ---------------------------------------------------------------- the screens
create or replace function public.console_partners(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; vm boolean; pm boolean; today date := (now() at time zone 'Europe/Bucharest')::date;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if s.role = 'gate' then return public._err('permission_denied'); end if;
  vm := public._partner_money(s, e.id, 'vendors'); pm := public._partner_money(s, e.id, 'partners');
  return jsonb_build_object('ok', true,
    'can', jsonb_build_object('vendors', public._vend_edits(s, e.id), 'partners', public._partner_edits(s, e.id), 'vendor_money', vm, 'partner_money', pm, 'pay', s.role in ('owner', 'finance'), 'me', s.id),
    'days', (select coalesce(jsonb_agg(d.day order by d.day_no), '[]'::jsonb) from public.event_days d where d.event_id = e.id),
    'areas', (select coalesce(jsonb_agg(jsonb_build_object('key', a.key, 'name', a.name) order by a.sort), '[]'::jsonb) from public.event_areas a where a.event_id = e.id),
    'pitches', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'area', p.area_key, 'area_name', (select name from public.event_areas a where a.event_id = e.id and a.key = p.area_key),
        'code', p.code, 'size', p.size, 'power_kw', p.power_kw, 'rent', case when vm then p.rent end, 'note', p.note,
        'trader', (select jsonb_build_object('id', t.id, 'name', t.name, 'status', t.status) from public.traders t where t.pitch_id = p.id and t.status <> 'declined' limit 1)) order by p.sort, p.code), '[]'::jsonb)
      from public.pitches p where p.event_id = e.id),
    'traders', (select coalesce(jsonb_agg(public._trader_json(t, vm) order by t.status = 'declined', t.name), '[]'::jsonb) from public.traders t where t.event_id = e.id),
    'sponsors', (select coalesce(jsonb_agg(jsonb_build_object('id', sp.id, 'name', sp.name, 'tier', sp.tier, 'status', sp.status, 'contact', case when pm then sp.contact end, 'note', sp.note,
        'owner', sp.owner, 'owner_name', split_part((select name from public.staff where id = sp.owner), ' ·', 1),
        'money', case when pm then jsonb_build_object('cash', sp.cash, 'in_kind', sp.in_kind, 'in_kind_note', sp.in_kind_note,
          'received', coalesce((select sum(amount) from public.sponsor_payments where sponsor_id = sp.id), 0)) end,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('id', it.id, 'title', it.title, 'kind', it.kind, 'due_on', it.due_on, 'team', it.team_id,
            'team_name', (select name from public.teams where id = it.team_id), 'owner', it.owner, 'owner_name', split_part((select name from public.staff where id = it.owner), ' ·', 1),
            'done', it.done, 'done_at', it.done_at, 'done_by', it.done_by, 'proof', it.proof, 'late', not it.done and it.due_on < today,
            'mine', it.owner = s.id) order by it.done, it.due_on nulls last, it.sort), '[]'::jsonb) from public.sponsor_items it where it.sponsor_id = sp.id))
        order by sp.status = 'cancelled', sp.cash + sp.in_kind desc), '[]'::jsonb)
      from public.sponsors sp where sp.event_id = e.id),
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.sort), '[]'::jsonb) from public.teams t where t.event_id = e.id and t.parent_id is null),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', split_part(st.name, ' ·', 1)) order by st.name), '[]'::jsonb)
      from public.staff st where st.active and st.role <> 'gate' and (st.role in ('owner', 'finance') or exists (select 1 from public.event_staff es where es.event_id = e.id and es.staff_id = st.id))));
end $$;

create or replace function public.console_modules(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  return jsonb_build_object('ok', true,
    'budget', public._bud_reads(s, e.id),
    'budget_orders', public._bud_all(s, e.id) or exists (select 1 from public.budget_lines l where l.event_id = e.id and public._bud_line_sees(s, l)),
    'crew', public._runs_event(s, e.id) or exists (select 1 from public.teams t where t.event_id = e.id and public._leads_team(s, t.id)),
    'lineup', public._lineup_edits(s, e.id) or public._lineup_fees(s, e.id),
    'production', public._prod_sees(s, e.id),
    'partners', s.role <> 'gate' and exists (select 1 from public.pitches p where p.event_id = e.id union all select 1 from public.sponsors sp where sp.event_id = e.id
      union all select 1 from public.teams t where t.event_id = e.id and t.module in ('vendors', 'partners')));
end $$;

-- ---------------------------------------------------------------- rights
revoke execute on function public._module_member(public.staff, uuid, text) from public, anon, authenticated;
revoke execute on function public._vend_edits(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._partner_edits(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._partner_money(public.staff, uuid, text) from public, anon, authenticated;
revoke execute on function public._trader_json(public.traders, boolean) from public, anon, authenticated;
grant execute on function public.pitch_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.trader_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.trader_sales_set(text, uuid, date, numeric, text) to anon, authenticated;
grant execute on function public.partner_payment(text, text, uuid, numeric, date) to anon, authenticated;
grant execute on function public.trader_credentials(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.sponsor_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.sponsor_item_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.console_partners(text, text) to anon, authenticated;
grant execute on function public.console_modules(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- the demo (service role only; after the crew seed): the traders' team under the bars (Cătălina
-- keeps them), the partners' team under marketing (Andreea), the food court's and the merch row's pitches, invented traders at
-- every stage, a credential type for their staff, and invented sponsors with what the festival promised them
create or replace function public._uan_partners_seed()
returns jsonb language plpgsql security definer set search_path = public as $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027'); bar uuid; mk uuid; vt uuid; pt uuid; cat public.staff; man public.staff; fin public.staff;
  r record; k int := 0; sid uuid; prod uuid;
begin
  if bp is null then return jsonb_build_object('ok', false, 'error', 'no_event'); end if;
  -- after a reset the teams and pitches stay and the traders and sponsors go: each part is seeded when it is missing
  if exists (select 1 from public.traders where event_id = bp) or exists (select 1 from public.sponsors where event_id = bp) then return jsonb_build_object('ok', true, 'seeded', false); end if;
  select * into cat from public.staff where name like 'Cătălina Dumitru%' and active order by created_at limit 1;
  select * into man from public.staff where pin = '202601'; select * into fin from public.staff where pin = '202602';
  select id into bar from public.teams where event_id = bp and name = 'Baruri' limit 1;
  select id into mk from public.teams where event_id = bp and parent_id is null and name = 'Marketing';
  select id into prod from public.teams where event_id = bp and name in ('Producție', 'Producție și site') limit 1;
  if bar is not null and not exists (select 1 from public.teams where event_id = bp and module = 'vendors') then
    insert into public.teams(event_id, parent_id, name, sort, module) values (bp, bar, 'Comercianți', 1, 'vendors') returning id into vt;
    if cat.id is not null then insert into public.team_members(team_id, staff_id, lead) values (vt, cat.id, true) on conflict do nothing; end if;
  end if;
  if mk is not null and not exists (select 1 from public.teams where event_id = bp and module = 'partners') then
    insert into public.teams(event_id, parent_id, name, sort, module) values (bp, mk, 'Parteneri', 1, 'partners') returning id into pt;
    if man.id is not null then insert into public.team_members(team_id, staff_id, lead) values (pt, man.id, true) on conflict do nothing; end if;
  end if;
  -- the pitches: the food court (3x3 m, 6 kW), the merch row (3x2 m), two in the camping
  if not exists (select 1 from public.pitches where event_id = bp) then
    insert into public.pitches(event_id, area_key, code, size, power_kw, rent, sort)
    select bp, 'festival', 'F-' || lpad(g::text, 2, '0'), '3x3 m', 6, case when g <= 4 then 6500 else 5000 end, g from generate_series(1, 12) g;
    insert into public.pitches(event_id, area_key, code, size, power_kw, rent, sort)
    select bp, 'festival', 'M-' || lpad(g::text, 2, '0'), '3x2 m', 2, 3000, 20 + g from generate_series(1, 4) g;
    insert into public.pitches(event_id, area_key, code, size, power_kw, rent, sort) values (bp, 'camping', 'C-01', '3x3 m', 6, 2500, 30), (bp, 'camping', 'C-02', '3x3 m', 6, 2500, 31);
  end if;
  for r in select * from (values
      ('Burger Mare', 'food', 'F-01', 'contracted', 12, 8, true, true, true), ('Langoși de la Mare', 'food', 'F-02', 'contracted', 15, 6, true, true, true),
      ('Pizza Foc', 'food', 'F-03', 'contracted', 12, 7, true, true, false), ('Shaorma Nord', 'food', 'F-04', 'contracted', 15, 8, true, false, true),
      ('Vegan Bowl', 'food', 'F-05', 'accepted', 12, 5, false, false, false), ('Clătite pe Plajă', 'food', 'F-06', 'accepted', 12, 4, true, false, false),
      ('Cafea Răcoritoare', 'drinks', 'F-07', 'contracted', 10, 4, true, true, true), ('Smoothie Coastă', 'drinks', null, 'applied', 10, 3, false, false, false),
      ('Tricouri Litoral', 'merch', 'M-01', 'contracted', 15, 3, false, true, true), ('Accesorii Festival', 'merch', 'M-02', 'accepted', 15, 2, false, true, false),
      ('Încărcare Telefoane', 'services', 'C-01', 'contracted', 10, 2, false, true, true), ('Grătar Camping', 'food', null, 'declined', 12, 6, false, false, false)) as x(nm, kind, pcode, st, com, staff, permit, fisc, ins) loop
    k := k + 1;
    insert into public.traders(event_id, name, kind, status, pitch_id, rent, commission, staff_count, food_permit, fiscal, insurance, created_by, created_at)
    select bp, r.nm, r.kind, r.st, p.id, coalesce(p.rent, 0), r.com, r.staff, r.permit, r.fisc, r.ins, coalesce(cat.name, man.name), now() - (40 - k) * interval '1 day'
    from (select 1) one left join public.pitches p on p.event_id = bp and p.code = r.pcode;
  end loop;
  -- the advance on rent, paid by the contracted traders
  insert into public.trader_payments(trader_id, amount, received_on, by_name)
  select t.id, round(t.rent * 0.5), current_date - 12, split_part(fin.name, ' ·', 1) from public.traders t where t.event_id = bp and t.status = 'contracted';
  -- their staff's credentials
  insert into public.credential_types(event_id, key, name, color, days, areas, protected, quota, sort)
  values (bp, 'vendor', 'Comerciant', '#FF9F0A', null, '{festival,camping}', false, 6, 6) on conflict do nothing;
  -- the sponsors (invented brands) and what the festival promised them
  for r in select * from (values
      ('Brizo', 'Partener principal', 450000, 60000, 'Băuturi energizante pentru staff, 5 zile', 'signed', 'sp1'),
      ('Kaldo Telecom', 'Partener oficial', 220000, 0, null, 'signed', 'sp2'),
      ('Marea Bank', 'Partener cashless', 120000, 40000, 'Brățări cashless, 140.000 de bucăți', 'signed', 'sp3'),
      ('Pixel Moda', 'Furnizor oficial', 0, 35000, 'Tricouri pentru voluntari și staff', 'talks', 'sp4')) as x(nm, tier, cash, kind, note, st, tag) loop
    insert into public.sponsors(event_id, name, tier, cash, in_kind, in_kind_note, status, owner, created_at)
    values (bp, r.nm, r.tier, r.cash, r.kind, r.note, r.st, man.id, now() - interval '50 days') returning id into sid;
    insert into public.sponsor_items(sponsor_id, title, kind, due_on, team_id, owner, done, done_at, done_by, proof, sort)
    select sid, x.t, x.k, x.d::date, case x.tm when 'mk' then mk when 'prod' then prod else null end, case x.w when 'man' then man.id when 'cat' then cat.id else null end,
      x.done, case when x.done then now() - interval '6 days' end, case when x.done then split_part(man.name, ' ·', 1) end, x.proof, x.s
    from (values
      ('sp1', 'Logo pe ecranele de lângă Main Stage, între seturi', 'branding', '2027-07-06', 'prod', 'man', false, null, 1),
      ('sp1', 'Zona Brizo lângă Stage B, 10x10 m, cu curent', 'activation', '2027-07-05', 'prod', 'man', false, null, 2),
      ('sp1', 'Patru postări comune pe Instagram înainte de festival', 'digital', '2027-06-30', 'mk', 'man', false, null, 3),
      ('sp1', 'Anunțul partenerului principal, odată cu line-up-ul', 'digital', '2026-12-05', 'mk', 'man', true, 'Postat pe 5 decembrie, pe toate rețelele', 4),
      ('sp1', '40 de abonamente VIP pentru invitații lor', 'tickets', '2027-06-15', 'mk', 'man', false, null, 5),
      ('sp2', 'Wi-Fi gratuit în zona Golden Circle, cu numele lor', 'branding', '2027-07-01', 'prod', 'man', false, null, 1),
      ('sp2', 'Stația de încărcare telefoane cu logo', 'activation', '2027-07-05', 'mk', 'cat', false, null, 2),
      ('sp2', 'Mențiune în emailul de confirmare a biletelor', 'digital', '2026-11-30', 'mk', 'man', true, 'În șablonul emailului din 30 noiembrie', 3),
      ('sp3', 'Logo pe brățările cashless', 'branding', '2027-05-15', 'mk', 'man', false, null, 1),
      ('sp3', 'Puncte de reîncărcare cashless la toate porțile', 'activation', '2027-07-06', 'prod', 'man', false, null, 2)) as x(tag, t, k, d, tm, w, done, proof, s)
    where x.tag = r.tag;
  end loop;
  insert into public.sponsor_payments(sponsor_id, amount, received_on, by_name)
  select sp.id, round(sp.cash * 0.3), current_date - 20, split_part(fin.name, ' ·', 1) from public.sponsors sp where sp.event_id = bp and sp.status = 'signed';
  return jsonb_build_object('ok', true, 'pitches', (select count(*) from public.pitches where event_id = bp), 'traders', k, 'sponsors', (select count(*) from public.sponsors where event_id = bp));
end $$;
revoke execute on function public._uan_partners_seed() from public, anon, authenticated;
