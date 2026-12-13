-- UAN departments and budgets (13 Dec 2026, step 5 of the plan, after the festival team's feedback: "planning done once, the
-- budgets set once, then everyone knows how the money is spent and how much they have").
-- A department is the top level of an edition's teams; its lead is the head. Finance gives each department an envelope and the
-- head splits it into lines for its teams. Finance (or the owner) approves the budget once: envelopes and lines keep that as
-- their baseline, and from then on every change of an amount is a move with a reason. Inside a department its head (or who runs
-- the edition, finance, the owner) moves money at once, and a team lead under the head asks the head; across departments finance
-- decides (a request, so it is on Home and in Telegram with buttons), unless finance or the owner moves it. Reading is wide:
-- everyone on the edition but the scanners sees every department's totals, a department's people see its lines, and the orders
-- and invoices stay with the lines' leads, who runs the edition and finance (as in 029). Redefines from 029 `_bud_line_json`,
-- `budget_line_set`, `budget_line_remove`, `console_budget`, `_uan_budget_seed`; from 031 `_request_custom`, `_request_json`;
-- from 032 `console_modules`.

alter table public.teams add column if not exists budget numeric(12,2) check (budget is null or budget >= 0);
alter table public.teams add column if not exists budget_baseline numeric(12,2);
alter table public.budget_lines add column if not exists baseline numeric(12,2);
alter table public.budget_lines alter column department drop not null;

create table if not exists public.budget_plans (
  event_id uuid primary key references public.events(id) on delete cascade,
  approved_at timestamptz not null default now(),
  approved_by uuid references public.staff(id) on delete set null,
  approved_name text,
  total numeric(12,2) not null default 0
);
create table if not exists public.budget_moves (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  kind text not null check (kind in ('inside', 'across', 'add', 'remove')),
  from_team uuid references public.teams(id) on delete set null,          -- the department giving (null when new money comes in)
  from_line uuid references public.budget_lines(id) on delete set null,   -- null: the department's reserve
  from_name text,
  to_team uuid references public.teams(id) on delete set null,            -- the department receiving (null when money is taken out)
  to_line uuid references public.budget_lines(id) on delete set null,
  to_name text,
  amount numeric(12,2) not null check (amount > 0),
  reason text not null,
  status text not null default 'pending' check (status in ('pending', 'done', 'declined', 'failed')),
  request_id uuid references public.staff_requests(id) on delete set null,
  requested_by uuid references public.staff(id) on delete set null,
  requested_name text,
  decided_name text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists budget_moves_event_idx on public.budget_moves(event_id, created_at desc);
alter table public.budget_plans enable row level security;
alter table public.budget_moves enable row level security;

-- ---------------------------------------------------------------- departments
-- the department a team belongs to: its top-level ancestor
create or replace function public._dept_of(p_team uuid)
returns uuid language sql stable security definer set search_path = public as $$
  with recursive up as (select id, parent_id from public.teams where id = p_team
    union all select t.id, t.parent_id from public.teams t join up on t.id = up.parent_id)
  select id from up where parent_id is null limit 1
$$;

-- lines kept before 033 named their department in text: they move to the top-level team of that name (made if missing)
do $$
declare l record; t uuid;
begin
  for l in select * from public.budget_lines where team_id is null and department is not null loop
    select id into t from public.teams where event_id = l.event_id and parent_id is null and lower(name) = lower(l.department) limit 1;
    if t is null then
      insert into public.teams(event_id, name, sort) values (l.event_id, l.department,
        (select coalesce(max(sort), 0) + 1 from public.teams where event_id = l.event_id and parent_id is null)) returning id into t;
    end if;
    update public.budget_lines set team_id = t where id = l.id;
  end loop;
end $$;

-- the department's name stays written on the line (audit lines and older screens read it)
create or replace function public._bud_line_dept()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.department := coalesce((select name from public.teams where id = public._dept_of(new.team_id)), new.department);
  return new;
end $$;
drop trigger if exists budget_lines_dept on public.budget_lines;
create trigger budget_lines_dept before insert or update of team_id on public.budget_lines for each row execute function public._bud_line_dept();

-- reads the budget's totals: everyone on the edition but the scanners
create or replace function public._bud_reads(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and s.role <> 'gate' and public._sees_event(s, p_event)
$$;
-- heads a department: a lead of its top-level team
create or replace function public._dept_head(s public.staff, p_dept uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.team_members m where m.team_id = p_dept and m.staff_id = s.id and m.lead)
$$;
-- leads any team of the department
create or replace function public._dept_leads_any(s public.staff, p_dept uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.team_members m where m.staff_id = s.id and m.lead and m.team_id in (select public._team_tree(p_dept)))
$$;
-- changes a department's lines and moves money inside it at once: its head, who runs the edition, finance, the owner
create or replace function public._dept_edits(s public.staff, p_dept uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and exists (select 1 from public.teams t where t.id = p_dept and t.parent_id is null
    and public._sees_event(s, t.event_id) and (public._bud_all(s, t.event_id) or public._dept_head(s, t.id)))
$$;
-- sees a department's lines (not its orders): the above, or anyone in one of its teams
create or replace function public._dept_reads_lines(s public.staff, p_dept uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public._dept_edits(s, p_dept) or exists (select 1 from public.teams t where t.id = p_dept and public._bud_reads(s, t.event_id)
    and exists (select 1 from public.team_members m where m.staff_id = s.id and m.team_id in (select public._team_tree(p_dept))))
$$;
create or replace function public._dept_lines_sum(p_dept uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(l.amount), 0) from public.budget_lines l where l.team_id in (select public._team_tree(p_dept))
$$;
-- the envelope: what finance gave (until it gives one, what the lines add up to)
create or replace function public._dept_envelope(p_dept uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(t.budget, public._dept_lines_sum(t.id)) from public.teams t where t.id = p_dept
$$;
-- the reserve: the envelope not yet split into lines
create or replace function public._dept_reserve(p_dept uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select public._dept_envelope(p_dept) - public._dept_lines_sum(p_dept)
$$;
create or replace function public._bud_approved(p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.budget_plans where event_id = p_event)
$$;
-- how a side of a move reads: a line, or a department's reserve
create or replace function public._bud_side(p_name text, p_team uuid)
returns text language sql stable security definer set search_path = public as $$
  select case when p_team is null then null
    when p_name is not null then '„' || p_name || '” · ' || coalesce((select name from public.teams where id = p_team), '')
    else 'Neîmpărțit · ' || coalesce((select name from public.teams where id = p_team), '') end
$$;

-- a department as the person may see it: totals for everyone who reads the budget; the level says what else they get
create or replace function public._dept_json(s public.staff, t public.teams)
returns jsonb language sql stable security definer set search_path = public as $$
  with ls as (select l.id, l.amount from public.budget_lines l where l.team_id in (select public._team_tree(t.id)))
  select jsonb_build_object('id', t.id, 'name', t.name, 'sort', t.sort,
    'heads', (select coalesce(jsonb_agg(split_part(st.name, ' ·', 1) order by st.name), '[]'::jsonb)
      from public.team_members m join public.staff st on st.id = m.staff_id where m.team_id = t.id and m.lead and st.active),
    'envelope', public._dept_envelope(t.id), 'baseline', t.budget_baseline, 'set', t.budget is not null,
    'allocated', coalesce((select sum(amount) from ls), 0),
    'committed', coalesce((select sum(o.amount) from public.purchase_orders o join ls on ls.id = o.line_id where o.status = 'approved'), 0),
    'pending', coalesce((select sum(o.amount) from public.purchase_orders o join ls on ls.id = o.line_id where o.status = 'pending'), 0),
    'invoiced', coalesce((select sum(i.amount) from public.invoices i join public.purchase_orders o on o.id = i.po_id join ls on ls.id = o.line_id where i.status <> 'rejected'), 0),
    'paid', coalesce((select sum(i.amount) from public.invoices i join public.purchase_orders o on o.id = i.po_id join ls on ls.id = o.line_id where i.status = 'paid'), 0),
    'unpaid', coalesce((select sum(i.amount) from public.invoices i join public.purchase_orders o on o.id = i.po_id join ls on ls.id = o.line_id where i.status in ('received', 'confirmed')), 0),
    'lines', (select count(*) from ls),
    'level', case when public._bud_all(s, t.event_id) or public._dept_head(s, t.id) then 'full' when public._dept_reads_lines(s, t.id) then 'lines' else 'totals' end,
    'edit', public._dept_edits(s, t.id),
    'move', public._dept_edits(s, t.id) or public._dept_leads_any(s, t.id))
$$;

-- what a line has (redefined from 029): its department, its baseline
create or replace function public._bud_line_json(l public.budget_lines)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', l.id, 'dept', public._dept_of(l.team_id),
    'department', coalesce((select name from public.teams where id = public._dept_of(l.team_id)), l.department),
    'team', l.team_id, 'team_name', (select name from public.teams where id = l.team_id),
    'name', l.name, 'amount', l.amount, 'baseline', l.baseline, 'note', l.note,
    'committed', coalesce((select sum(amount) from public.purchase_orders where line_id = l.id and status = 'approved'), 0),
    'pending', coalesce((select sum(amount) from public.purchase_orders where line_id = l.id and status = 'pending'), 0),
    'invoiced', coalesce((select sum(i.amount) from public.invoices i join public.purchase_orders o on o.id = i.po_id where o.line_id = l.id and i.status <> 'rejected'), 0),
    'paid', coalesce((select sum(i.amount) from public.invoices i join public.purchase_orders o on o.id = i.po_id where o.line_id = l.id and i.status = 'paid'), 0))
$$;

-- ---------------------------------------------------------------- envelopes and the approval
create or replace function public.budget_dept_set(p_session text, p_slug text, p_team uuid, p_amount numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; t public.teams; amt numeric := round(p_amount, 2);
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  select * into t from public.teams where id = p_team and event_id = e.id and parent_id is null;
  if t.id is null then return public._err('bad_input'); end if;
  if not public._bud_all(s, e.id) then
    perform public._audit_ev(s.name, s.role, 'Încercare modificare buget', e.name || ': ' || t.name, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  if public._bud_approved(e.id) then return public._err('budget_approved'); end if;
  if amt is not null and (amt < 0 or amt > 1e10) then return public._err('bad_input'); end if;
  if amt is not null and amt < public._dept_lines_sum(t.id) then return public._err('below_lines') || jsonb_build_object('lines', public._dept_lines_sum(t.id)); end if;
  update public.teams set budget = amt where id = t.id;
  perform public._audit_ev(s.name, s.role, 'Buget de departament', e.name || ': ' || t.name || ' · ' || coalesce(public._bud_eur(t.budget), '—') || ' → ' || coalesce(public._bud_eur(amt), '—'), 'allowed', e.id);
  return jsonb_build_object('ok', true);
end $$;

-- finance approves the budget once: what each department and line has becomes the baseline
create or replace function public.budget_approve(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; tot numeric; r record;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if s.role not in ('owner', 'finance') then
    perform public._audit_ev(s.name, s.role, 'Încercare aprobare buget', e.name, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  if public._bud_approved(e.id) then return public._err('budget_approved'); end if;
  if not exists (select 1 from public.budget_lines where event_id = e.id) then return public._err('bad_input'); end if;
  update public.teams t set budget = coalesce(t.budget, public._dept_lines_sum(t.id))
    where t.event_id = e.id and t.parent_id is null and (t.budget is not null or exists (select 1 from public.budget_lines l where l.team_id in (select public._team_tree(t.id))));
  update public.teams set budget_baseline = budget where event_id = e.id and parent_id is null and budget is not null;
  update public.budget_lines set baseline = amount where event_id = e.id;
  tot := coalesce((select sum(budget) from public.teams where event_id = e.id and parent_id is null), 0)
    + coalesce((select sum(amount) from public.budget_lines where event_id = e.id and team_id is null), 0);
  insert into public.budget_plans(event_id, approved_by, approved_name, total) values (e.id, s.id, s.name, tot);
  perform public._audit_ev(s.name, s.role, 'Buget aprobat', e.name || ': ' || public._bud_eur(tot), 'allowed', e.id);
  for r in select distinct m.staff_id, t.name, t.budget from public.teams t join public.team_members m on m.team_id = t.id and m.lead
      where t.event_id = e.id and t.parent_id is null and t.budget is not null and m.staff_id <> s.id loop
    perform public._notify(r.staff_id, 'budget', 'Bugetul ediției e aprobat', e.name || ': ' || r.name || ' are ' || public._bud_eur(r.budget), '#/e/' || e.slug || '/buget', e.id);
  end loop;
  return jsonb_build_object('ok', true, 'total', tot);
end $$;

-- ---------------------------------------------------------------- lines (redefined from 029): a line belongs to a team, inside its department's envelope
create or replace function public.budget_line_set(p_session text, p_slug text, p_line jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; l public.budget_lines; lid uuid; nm text := left(btrim(coalesce(p_line->>'name', '')), 120); amt numeric;
  tm uuid; dp uuid; odp uuid; appr boolean; env numeric; sm numeric; mid uuid;
  nt text := nullif(left(btrim(coalesce(p_line->>'note', '')), 300), ''); rsn text := nullif(left(btrim(coalesce(p_line->>'reason', '')), 300), '');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  select id into tm from public.teams where id::text = coalesce(p_line->>'team', '') and event_id = e.id;
  if tm is null then return public._err('bad_input'); end if;
  dp := public._dept_of(tm);
  if coalesce(p_line->>'id', '') <> '' then
    select * into l from public.budget_lines where id::text = p_line->>'id' and event_id = e.id for update;
    if l.id is null then return public._err('not_found'); end if;
    odp := public._dept_of(l.team_id);
  end if;
  if not public._dept_edits(s, dp) or (l.id is not null and not (public._bud_all(s, e.id) or (odp is not null and public._dept_edits(s, odp)))) then
    perform public._audit_ev(s.name, s.role, 'Încercare modificare buget', e.name || ': ' || nm, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  begin amt := round(coalesce(nullif(p_line->>'amount', ''), coalesce(l.amount, 0)::text)::numeric, 2); exception when others then return public._err('bad_input'); end;
  if length(nm) < 2 or amt is null or amt < 0 or amt > 1e10 then return public._err('bad_input'); end if;
  if l.id is not null and amt < coalesce((select sum(amount) from public.purchase_orders where line_id = l.id and status = 'approved'), 0) then
    return public._err('below_committed');
  end if;
  appr := public._bud_approved(e.id);
  if appr then
    -- after the approval an amount changes only through a move, and a line stays in its department
    if l.id is not null and odp is distinct from dp then return public._err('other_department'); end if;
    if l.id is not null and amt <> l.amount then return public._err('use_move'); end if;
    if l.id is null and amt > public._dept_reserve(dp) then return public._err('not_enough') || jsonb_build_object('left', greatest(0, public._dept_reserve(dp))); end if;
  else
    select budget into env from public.teams where id = dp;
    sm := public._dept_lines_sum(dp) - case when l.id is not null and odp = dp then l.amount else 0 end + amt;
    if env is null and not public._bud_all(s, e.id) then return public._err('no_envelope'); end if;
    if env is not null and sm > env then
      -- finance or who runs the edition is setting the budget: the envelope grows; a head stays inside it
      if public._bud_all(s, e.id) then update public.teams set budget = sm where id = dp;
      else return public._err('over_envelope') || jsonb_build_object('left', greatest(0, env - (sm - amt))); end if;
    end if;
  end if;
  if l.id is not null then
    update public.budget_lines set team_id = tm, name = nm, amount = amt, note = nt, updated_at = now() where id = l.id returning id into lid;
    perform public._audit_ev(s.name, s.role, 'Linie de buget schimbată', e.name || ': ' || coalesce((select name from public.teams where id = dp), '') || ' · ' || nm
      || case when amt <> l.amount then ' · ' || public._bud_eur(l.amount) || ' → ' || public._bud_eur(amt) else '' end, 'allowed', e.id);
  else
    insert into public.budget_lines(event_id, team_id, name, amount, note, sort, created_by)
    values (e.id, tm, nm, case when appr then 0 else amt end, nt, (select coalesce(max(sort), 0) + 1 from public.budget_lines where event_id = e.id), s.id)
    returning id into lid;
    if appr and amt > 0 then
      -- a new line after the approval takes its money from the department's reserve, on the record
      insert into public.budget_moves(event_id, kind, from_team, to_team, to_line, to_name, amount, reason, requested_by, requested_name)
      values (e.id, 'inside', dp, dp, lid, nm, amt, coalesce(rsn, 'Linie nouă'), s.id, s.name) returning id into mid;
      perform public._budget_move_apply(mid, s.name);
    end if;
    perform public._audit_ev(s.name, s.role, 'Linie de buget nouă', e.name || ': ' || coalesce((select name from public.teams where id = dp), '') || ' · ' || nm || ' · ' || public._bud_eur(amt), 'allowed', e.id);
  end if;
  return jsonb_build_object('ok', true, 'id', lid);
end $$;

create or replace function public.budget_line_remove(p_session text, p_line uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; l public.budget_lines; e public.events; dp uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into l from public.budget_lines where id = p_line;
  if l.id is null then return public._err('permission_denied'); end if;
  dp := public._dept_of(l.team_id);
  if not (public._bud_all(s, l.event_id) or (dp is not null and public._dept_edits(s, dp))) then return public._err('permission_denied'); end if;
  if exists (select 1 from public.purchase_orders where line_id = l.id) then return public._err('has_orders'); end if;
  select * into e from public.events where id = l.event_id;
  -- after the approval its money stays in the department, as reserve
  if dp is not null and public._bud_approved(e.id) then update public.teams set budget = public._dept_lines_sum(id) where id = dp and budget is null; end if;
  delete from public.budget_lines where id = l.id;
  perform public._audit_ev(s.name, s.role, 'Linie de buget scoasă', e.name || ': ' || coalesce(l.department, '') || ' · ' || l.name, 'allowed', e.id);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- moves
-- applies a move, checking again that the money is there (lines never go below what approved orders commit)
create or replace function public._budget_move_apply(p_move uuid, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.budget_moves; avail numeric;
begin
  select * into m from public.budget_moves where id = p_move for update;
  if m.id is null or m.status <> 'pending' then return public._err('request_closed'); end if;
  if m.from_line is not null then avail := public._bud_left(m.from_line);
  elsif m.from_team is not null then avail := public._dept_reserve(m.from_team); end if;
  if m.from_team is not null and coalesce(avail, 0) < m.amount then
    return public._err('not_enough') || jsonb_build_object('left', greatest(0, coalesce(avail, 0)));
  end if;
  -- a department keeps its envelope as a number from now on
  update public.teams set budget = public._dept_lines_sum(id) where id in (m.from_team, m.to_team) and budget is null;
  if m.kind in ('across', 'remove') then update public.teams set budget = budget - m.amount where id = m.from_team; end if;
  if m.kind in ('across', 'add') then update public.teams set budget = budget + m.amount where id = m.to_team; end if;
  if m.from_line is not null then update public.budget_lines set amount = amount - m.amount, updated_at = now() where id = m.from_line; end if;
  if m.to_line is not null then update public.budget_lines set amount = amount + m.amount, updated_at = now() where id = m.to_line; end if;
  update public.budget_moves set status = 'done', decided_name = p_by, decided_at = now() where id = m.id;
  return jsonb_build_object('ok', true);
end $$;

-- tells a department's heads that money left or reached it (not the person who did it)
create or replace function public._bud_move_notify(m public.budget_moves, p_not uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare r record; e public.events;
begin
  select * into e from public.events where id = m.event_id;
  for r in select distinct mm.staff_id from public.team_members mm where mm.lead and mm.team_id in (m.from_team, m.to_team) and not (mm.staff_id = any (array_remove(p_not, null))) loop
    perform public._notify(r.staff_id, 'budget', 'Buget mutat: ' || public._bud_eur(m.amount),
      e.name || ': ' || coalesce(public._bud_side(m.from_name, m.from_team), 'buget nou') || ' → ' || coalesce(public._bud_side(m.to_name, m.to_team), 'scos din buget') || ' · ' || m.reason,
      '#/e/' || e.slug || '/buget', e.id);
  end loop;
end $$;

create or replace function public.budget_move(p_session text, p_slug text, p_move jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; fl public.budget_lines; tl public.budget_lines; fd uuid; td uuid; amt numeric; avail numeric; k text;
  direct boolean; ask boolean; apr uuid; mid uuid; rid uuid; m public.budget_moves; res jsonb;
  rsn text := left(btrim(coalesce(p_move->>'reason', '')), 300);
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._bud_reads(s, e.id) then return public._err('permission_denied'); end if;
  begin amt := round((p_move->>'amount')::numeric, 2); exception when others then return public._err('bad_input'); end;
  if amt is null or amt <= 0 or amt > 1e10 or length(rsn) < 3 then return public._err('bad_input'); end if;
  -- where the money comes from: a line, a department's reserve, or (finance) new money
  if coalesce(p_move->>'from_line', '') <> '' then
    select * into fl from public.budget_lines where id::text = p_move->>'from_line' and event_id = e.id;
    if fl.id is null or fl.team_id is null then return public._err('bad_input'); end if;
    fd := public._dept_of(fl.team_id);
  elsif coalesce(p_move->>'from_dept', '') <> '' then
    select id into fd from public.teams where id::text = p_move->>'from_dept' and event_id = e.id and parent_id is null;
    if fd is null then return public._err('bad_input'); end if;
  end if;
  -- where it goes: a line, a department's reserve, or (finance) out of the budget
  if coalesce(p_move->>'to_line', '') <> '' then
    select * into tl from public.budget_lines where id::text = p_move->>'to_line' and event_id = e.id;
    if tl.id is null or tl.team_id is null then return public._err('bad_input'); end if;
    td := public._dept_of(tl.team_id);
  elsif coalesce(p_move->>'to_dept', '') <> '' then
    select id into td from public.teams where id::text = p_move->>'to_dept' and event_id = e.id and parent_id is null;
    if td is null then return public._err('bad_input'); end if;
  end if;
  if (fd is null and td is null) or (fl.id is not null and fl.id = tl.id) or (fl.id is null and tl.id is null and fd = td) then return public._err('bad_input'); end if;
  k := case when fd is null then 'add' when td is null then 'remove' when fd = td then 'inside' else 'across' end;
  direct := case k when 'inside' then public._dept_edits(s, fd) else s.role in ('owner', 'finance') end;
  ask := not direct and case k when 'inside' then public._dept_leads_any(s, fd)
    when 'across' then public._bud_all(s, e.id) or public._dept_leads_any(s, fd) or public._dept_leads_any(s, td) else false end;
  if not direct and not ask then
    perform public._audit_ev(s.name, s.role, 'Încercare mutare de buget', e.name || ': ' || public._bud_eur(amt), 'denied', e.id);
    return public._err('permission_denied');
  end if;
  avail := case when fl.id is not null then public._bud_left(fl.id) when fd is not null then public._dept_reserve(fd) end;
  if fd is not null and avail < amt then return public._err('not_enough') || jsonb_build_object('left', greatest(0, avail)); end if;
  insert into public.budget_moves(event_id, kind, from_team, from_line, from_name, to_team, to_line, to_name, amount, reason, requested_by, requested_name)
  values (e.id, k, fd, fl.id, fl.name, td, tl.id, tl.name, amt, rsn, s.id, s.name) returning * into m;
  if direct then
    res := public._budget_move_apply(m.id, s.name);
    if not coalesce((res->>'ok')::boolean, false) then return res; end if;
    perform public._audit_ev(s.name, s.role, 'Buget mutat', e.name || ': ' || public._bud_eur(amt) || ' · ' || coalesce(public._bud_side(m.from_name, fd), 'buget nou')
      || ' → ' || coalesce(public._bud_side(m.to_name, td), 'scos din buget') || ' · ' || rsn, 'allowed', e.id);
    if k <> 'inside' then perform public._bud_move_notify(m, array[s.id]); end if;
    return jsonb_build_object('ok', true, 'id', m.id, 'status', 'done');
  end if;
  -- asked: inside a department its head decides, across departments finance
  if k = 'inside' then
    select mm.staff_id into apr from public.team_members mm join public.staff st on st.id = mm.staff_id
      where mm.team_id = fd and mm.lead and st.active and mm.staff_id <> s.id order by st.name limit 1;
  end if;
  apr := coalesce(apr, public._bud_approver(s.id));
  insert into public.staff_requests(kind, event_id, requested_by, approver, action, title, note, deadline)
  values ('approval', e.id, s.id, apr, jsonb_build_object('type', 'budget_move', 'move', m.id, 'event', e.slug),
    'Mutare de buget: ' || public._bud_eur(amt) || ' → ' || coalesce(public._bud_side(m.to_name, td), ''), rsn, now() + interval '48 hours') returning id into rid;
  update public.budget_moves set request_id = rid where id = m.id;
  perform public._audit_ev(s.name, s.role, 'Mutare de buget cerută', e.name || ': ' || public._bud_eur(amt) || ' · ' || coalesce(public._bud_side(m.from_name, fd), '')
    || ' → ' || coalesce(public._bud_side(m.to_name, td), '') || ' · ' || rsn, 'allowed', e.id);
  return jsonb_build_object('ok', true, 'id', m.id, 'status', 'pending', 'approver', split_part((select name from public.staff where id = apr), ' ·', 1));
end $$;

-- the approver's decision (through console_request_decide, from the screen or Telegram)
create or replace function public._budget_move_decide(s public.staff, r public.staff_requests, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.budget_moves; e public.events; res jsonb;
begin
  select * into m from public.budget_moves where id::text = r.action->>'move';
  if m.id is null or m.status <> 'pending' then return public._err('request_closed'); end if;
  if not (s.role in ('owner', 'finance') or (m.kind = 'inside' and public._dept_edits(s, m.from_team))) then return public._err('permission_denied'); end if;
  select * into e from public.events where id = m.event_id;
  if not p_approve then
    update public.budget_moves set status = 'declined', decided_name = s.name, decided_at = now() where id = m.id;
    perform public._audit_ev(s.name, s.role, 'Mutare de buget refuzată', e.name || ': ' || public._bud_eur(m.amount) || ' · ' || m.reason, 'allowed', e.id);
    return jsonb_build_object('ok', true);
  end if;
  res := public._budget_move_apply(m.id, s.name);
  if not coalesce((res->>'ok')::boolean, false) then
    update public.budget_moves set status = 'failed', decided_name = s.name, decided_at = now() where id = m.id;
    return res;
  end if;
  perform public._audit_ev(s.name, s.role, 'Mutare de buget aprobată', e.name || ': ' || public._bud_eur(m.amount) || ' · ' || coalesce(public._bud_side(m.from_name, m.from_team), '')
    || ' → ' || coalesce(public._bud_side(m.to_name, m.to_team), '') || ' · ' || m.reason, 'allowed', e.id);
  if m.kind = 'across' then perform public._bud_move_notify(m, array[s.id, m.requested_by]); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- the edition's budget, as the person may see it (redefined from 029)
create or replace function public.console_budget(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; all_ boolean; today date := (now() at time zone 'Europe/Bucharest')::date; st jsonb; d14 numeric; days int; pl public.budget_plans;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._bud_reads(s, e.id) then return public._err('permission_denied'); end if;
  all_ := public._bud_all(s, e.id);
  select * into pl from public.budget_plans where event_id = e.id;
  if all_ then
    st := public._statement(e);
    d14 := coalesce((select sum(total) from public.orders where event_id = e.id and created_at > now() - interval '14 days'), 0) / 14.0;
    days := greatest(0, (e.starts_at at time zone 'Europe/Bucharest')::date - today);
  end if;
  return jsonb_build_object('ok', true,
    'can', jsonb_build_object('all', all_, 'manage', all_, 'pay', s.role in ('owner', 'finance'), 'me', s.id,
      'approve', s.role in ('owner', 'finance') and pl.event_id is null, 'move_any', s.role in ('owner', 'finance'),
      'orders', all_ or exists (select 1 from public.budget_lines l where l.event_id = e.id and public._bud_line_sees(s, l))),
    'plan', case when pl.event_id is not null then jsonb_build_object('approved_at', pl.approved_at, 'by', split_part(pl.approved_name, ' ·', 1), 'total', pl.total) end,
    'auto_limit', coalesce((select value from public.settings where key = 'po_auto_limit')::numeric, 2000),
    'departments', (select coalesce(jsonb_agg(public._dept_json(s, t) order by t.sort, t.created_at), '[]'::jsonb) from public.teams t
      where t.event_id = e.id and t.parent_id is null
        and (t.budget is not null or exists (select 1 from public.budget_lines l where l.team_id in (select public._team_tree(t.id))))),
    'unbudgeted', case when all_ then (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.sort, t.created_at), '[]'::jsonb) from public.teams t
      where t.event_id = e.id and t.parent_id is null and t.budget is null
        and not exists (select 1 from public.budget_lines l where l.team_id in (select public._team_tree(t.id)))) end,
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'dept', public._dept_of(t.id), 'top', t.parent_id is null) order by t.sort, t.created_at), '[]'::jsonb)
      from public.teams t where t.event_id = e.id),
    'lines', (select coalesce(jsonb_agg(public._bud_line_json(l) || jsonb_build_object('detail', public._bud_line_sees(s, l)) order by l.sort, l.created_at), '[]'::jsonb)
      from public.budget_lines l where l.event_id = e.id
        and (public._bud_line_sees(s, l) or (l.team_id is not null and public._dept_reads_lines(s, public._dept_of(l.team_id))))),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'number', public._po_label(o), 'line', o.line_id, 'supplier', o.supplier, 'description', o.description,
        'amount', o.amount, 'needed_by', o.needed_by, 'status', o.status, 'requested_by', o.requested_by,
        'request', case when o.status = 'pending' then o.request_id end, 'requested_name', o.requested_name, 'decided_by', o.decided_by,
        'decided_at', o.decided_at, 'created_at', o.created_at, 'note', o.note,
        'approver', (select split_part(st2.name, ' ·', 1) from public.staff_requests r join public.staff st2 on st2.id = r.approver where r.id = o.request_id and r.status = 'open'),
        'doc', (select jsonb_build_object('id', p.id, 'title', p.title) from public.doc_pages p where p.id = o.doc_page and p.archived_at is null and public._doc_sees(s, p)),
        'invoices', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'amount', i.amount, 'issued_on', i.issued_on, 'due_on', i.due_on, 'status', i.status,
            'received_name', i.received_name, 'confirmed_name', i.confirmed_name, 'paid_name', i.paid_name, 'paid_on', i.paid_on, 'note', i.note,
            'late', i.status in ('received', 'confirmed') and i.due_on < today,
            'can_confirm', public._runs_event(s, e.id) or s.role = 'owner' or (l.team_id is not null and public._leads_team(s, l.team_id)) or o.requested_by = s.id)
            order by i.issued_on, i.created_at), '[]'::jsonb) from public.invoices i where i.po_id = o.id))
        order by o.number desc), '[]'::jsonb)
      from public.purchase_orders o join public.budget_lines l on l.id = o.line_id where o.event_id = e.id and public._bud_line_sees(s, l)),
    'moves', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'from_team', m.from_team, 'from_line', m.from_line, 'to_team', m.to_team, 'to_line', m.to_line,
        'from_name', m.from_name, 'to_name', m.to_name, 'from_dept', (select name from public.teams where id = m.from_team), 'to_dept', (select name from public.teams where id = m.to_team),
        'amount', m.amount, 'reason', m.reason, 'status', m.status, 'by', split_part(m.requested_name, ' ·', 1), 'decided_by', split_part(m.decided_name, ' ·', 1),
        'at', m.created_at, 'decided_at', m.decided_at,
        'request', (select r.id from public.staff_requests r where r.id = m.request_id and r.status = 'open' and (r.approver = s.id or s.role = 'owner')),
        'approver', (select split_part(st2.name, ' ·', 1) from public.staff_requests r join public.staff st2 on st2.id = r.approver where r.id = m.request_id and r.status = 'open'))
        order by (m.status = 'pending') desc, m.created_at desc), '[]'::jsonb)
      from public.budget_moves m where m.event_id = e.id and (all_ or m.requested_by = s.id
        or (m.from_team is not null and public._dept_reads_lines(s, m.from_team)) or (m.to_team is not null and public._dept_reads_lines(s, m.to_team)))),
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'db', q.title) order by q.title nulls first, p.title), '[]'::jsonb)
      from public.doc_pages p left join public.doc_pages q on q.id = p.parent_id and q.kind = 'database'
      where p.event_id = e.id and p.archived_at is null and p.kind = 'page' and not p.is_template and public._doc_sees(s, p)),
    'income', case when all_ then jsonb_build_object('gross', st->'gross', 'refunds', st->'refunds', 'net', st->'organizer_net', 'fee_org', st->'fee_org',
        'tickets', st->'tickets', 'capacity', public._event_capacity(e.id), 'ticketing', e.ticketing, 'per_day', round(d14), 'days_left', days,
        'forecast', round((st->>'organizer_net')::numeric + d14 * days)) end);
end $$;

-- a team's page gets its department's money: the totals, its own lines, the invoices waiting on them, the latest moves
create or replace function public.console_team_budget(p_session text, p_team uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; tm public.teams; dt public.teams; today date := (now() at time zone 'Europe/Bucharest')::date; reads boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into tm from public.teams where id = p_team;
  if tm.id is null or not public._sees_event(s, tm.event_id) then return public._err('not_found'); end if;
  if not public._bud_reads(s, tm.event_id) then return public._err('permission_denied'); end if;
  select * into dt from public.teams where id = public._dept_of(tm.id);
  if dt.budget is null and not exists (select 1 from public.budget_lines l where l.team_id in (select public._team_tree(dt.id))) then
    return jsonb_build_object('ok', true, 'dept', null);
  end if;
  reads := public._dept_reads_lines(s, dt.id);
  return jsonb_build_object('ok', true, 'here', tm.id = dt.id, 'dept', public._dept_json(s, dt),
    'lines', (select coalesce(jsonb_agg(public._bud_line_json(l) || jsonb_build_object('detail', public._bud_line_sees(s, l)) order by l.sort, l.created_at), '[]'::jsonb)
      from public.budget_lines l where l.team_id in (select public._team_tree(tm.id)) and (reads or public._bud_line_sees(s, l))),
    'due', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'supplier', o.supplier, 'number', i.number, 'amount', i.amount, 'due_on', i.due_on,
        'status', i.status, 'late', i.due_on < today, 'po', public._po_label(o), 'line', l.name) order by i.due_on, i.created_at), '[]'::jsonb)
      from public.invoices i join public.purchase_orders o on o.id = i.po_id join public.budget_lines l on l.id = o.line_id
      where l.team_id in (select public._team_tree(tm.id)) and i.status in ('received', 'confirmed') and public._bud_line_sees(s, l)),
    'moves', case when reads then (select coalesce(jsonb_agg(x.j order by x.at desc), '[]'::jsonb) from (
        select m.created_at as at, jsonb_build_object('id', m.id, 'kind', m.kind, 'from_team', m.from_team, 'to_team', m.to_team, 'from_name', m.from_name, 'to_name', m.to_name,
          'from_dept', (select name from public.teams where id = m.from_team), 'to_dept', (select name from public.teams where id = m.to_team),
          'amount', m.amount, 'reason', m.reason, 'status', m.status, 'by', split_part(m.requested_name, ' ·', 1), 'at', m.created_at,
          'out', m.from_team = dt.id and m.to_team is distinct from dt.id, 'in', m.to_team = dt.id and m.from_team is distinct from dt.id) as j
        from public.budget_moves m where m.event_id = dt.event_id and (m.from_team = dt.id or m.to_team = dt.id) and m.status in ('pending', 'done')
        order by m.created_at desc limit 6) x) end);
end $$;

-- ---------------------------------------------------------------- the tabs (redefined from 032): everyone but the scanners reads the budget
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
    'production', public._prod_sees(s, e.id));
end $$;

-- ---------------------------------------------------------------- requests (redefined from 031): a budget move, and how it reads
create or replace function public._request_custom(s public.staff, r public.staff_requests, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return case r.action->>'type'
    when 'po_approve' then public._po_decide(s, r, p_approve)
    when 'artist_offer' then public._artist_offer_decide(s, r, p_approve)
    when 'budget_move' then public._budget_move_decide(s, r, p_approve)
    else null end;
end $$;

create or replace function public._request_json(r public.staff_requests)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', r.id, 'kind', r.kind, 'title', r.title, 'note', r.note, 'status', r.status,
    'created_at', r.created_at, 'decided_at', r.decided_at, 'decided_by', split_part(r.decided_by, ' ·', 1),
    'action', r.action, 'result', r.result,
    'event', (select jsonb_build_object('slug', e.slug, 'name', e.name, 'accent', e.accent) from public.events e where e.id = r.event_id),
    'from', (select jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role, 'title', st.title) from public.staff st where st.id = r.requested_by),
    'to', (select jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role) from public.staff st where st.id = r.approver),
    'change', case when r.kind = 'approval' and r.action->>'type' = 'po_approve' then
        (select jsonb_build_object('before', 'Rămân ' || public._bud_eur(public._bud_left(o.line_id)) || ' pe „' || l.name || '”', 'after', public._bud_eur(o.amount))
         from public.purchase_orders o join public.budget_lines l on l.id = o.line_id where o.id::text = r.action->>'po')
      when r.kind = 'approval' and r.action->>'type' = 'artist_offer' then
        jsonb_build_object('before', 'Plafonul: ' || public._bud_eur(coalesce((select value from public.settings where key = 'artist_fee_ceiling')::numeric, 150000)),
          'after', public._bud_eur((r.action->>'fee')::numeric))
      when r.kind = 'approval' and r.action->>'type' = 'budget_move' then
        (select jsonb_build_object('before', coalesce(public._bud_side(m.from_name, m.from_team), 'buget nou') || ': rămân '
            || public._bud_eur(case when m.from_line is not null then public._bud_left(m.from_line) else public._dept_reserve(m.from_team) end),
          'after', public._bud_eur(m.amount) || ' → ' || coalesce(public._bud_side(m.to_name, m.to_team), 'scos din buget'))
         from public.budget_moves m where m.id::text = r.action->>'move')
      when r.kind = 'approval' and r.action is not null then public._action_describe(r.action) end)
$$;

-- ---------------------------------------------------------------- rights
revoke execute on function public._dept_of(uuid) from public, anon, authenticated;
revoke execute on function public._bud_line_dept() from public, anon, authenticated;
revoke execute on function public._bud_reads(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._dept_head(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._dept_leads_any(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._dept_edits(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._dept_reads_lines(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._dept_lines_sum(uuid) from public, anon, authenticated;
revoke execute on function public._dept_envelope(uuid) from public, anon, authenticated;
revoke execute on function public._dept_reserve(uuid) from public, anon, authenticated;
revoke execute on function public._bud_approved(uuid) from public, anon, authenticated;
revoke execute on function public._bud_side(text, uuid) from public, anon, authenticated;
revoke execute on function public._dept_json(public.staff, public.teams) from public, anon, authenticated;
revoke execute on function public._bud_line_json(public.budget_lines) from public, anon, authenticated;
revoke execute on function public._budget_move_apply(uuid, text) from public, anon, authenticated;
revoke execute on function public._bud_move_notify(public.budget_moves, uuid[]) from public, anon, authenticated;
revoke execute on function public._budget_move_decide(public.staff, public.staff_requests, boolean) from public, anon, authenticated;
revoke execute on function public._request_custom(public.staff, public.staff_requests, boolean) from public, anon, authenticated;
revoke execute on function public._request_json(public.staff_requests) from public, anon, authenticated;
grant execute on function public.budget_dept_set(text, text, uuid, numeric) to anon, authenticated;
grant execute on function public.budget_approve(text, text) to anon, authenticated;
grant execute on function public.budget_line_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.budget_line_remove(text, uuid) to anon, authenticated;
grant execute on function public.budget_move(text, text, jsonb) to anon, authenticated;
grant execute on function public.console_budget(text, text) to anon, authenticated;
grant execute on function public.console_team_budget(text, uuid) to anon, authenticated;
grant execute on function public.console_modules(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- the demo (service role only; after the docs and links seeds, before the crew and lineup
-- seeds, which reuse the departments made here): Beach, Please! 2027's budget by department, approved by finance 45 days ago,
-- the orders behind the supplier contracts with their first invoices, the LED wall over its line waiting for finance, and the
-- moves since: production's head inside his department, marketing's poster money moved to the artists' travel, and security
-- asking production's reserve for a second ambulance (waiting for finance).
create or replace function public._uan_budget_seed()
returns jsonb language plpgsql security definer set search_path = public as $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027');
  man public.staff; fin public.staff; ops public.staff; bia public.staff; vic public.staff;
  prod uuid; sec uuid; lu uuid; bar uuid; clean uuid; vol uuid; mk uuid; deps uuid[];
  r record; lid uuid; oid uuid; k int := 0; rid uuid; cdb uuid; mid uuid;
begin
  if bp is null then return jsonb_build_object('ok', false, 'error', 'no_event'); end if;
  if exists (select 1 from public.budget_lines where event_id = bp) then return jsonb_build_object('ok', true, 'seeded', false); end if;
  select * into man from public.staff where pin = '202601'; select * into fin from public.staff where pin = '202602';
  select * into ops from public.staff where pin = '202604'; select * into bia from public.staff where pin = '202605';
  select * into vic from public.staff where name like 'Victor Enache%' order by created_at limit 1;
  select id into prod from public.teams where event_id = bp and name in ('Producție', 'Producție și site') order by parent_id is null desc limit 1;
  select id into sec from public.teams where event_id = bp and name = 'Securitate și acces' order by parent_id is null desc limit 1;
  -- the departments the later seeds staff (the line-up; bars, cleaning, volunteers), and marketing, kept by the edition's manager
  select id into lu from public.teams where event_id = bp and name = 'Line-up';
  if lu is null then insert into public.teams(event_id, name, sort, module) values (bp, 'Line-up', 6, 'lineup') returning id into lu; end if;
  select id into bar from public.teams where event_id = bp and name = 'Baruri';
  if bar is null then insert into public.teams(event_id, name, sort) values (bp, 'Baruri', 3) returning id into bar; end if;
  select id into clean from public.teams where event_id = bp and name = 'Curățenie';
  if clean is null then insert into public.teams(event_id, name, sort) values (bp, 'Curățenie', 4) returning id into clean; end if;
  select id into vol from public.teams where event_id = bp and name = 'Voluntari';
  if vol is null then insert into public.teams(event_id, name, sort) values (bp, 'Voluntari', 5) returning id into vol; end if;
  select id into mk from public.teams where event_id = bp and name in ('Marketing', 'Social media și reclame') order by name limit 1;
  if mk is null then insert into public.teams(event_id, name, sort) values (bp, 'Marketing', 7) returning id into mk; end if;
  insert into public.team_members(team_id, staff_id, lead) values (mk, man.id, true) on conflict do nothing;
  deps := array[lu, prod, sec, bar, clean, vol, mk];
  select id into cdb from public.doc_pages where event_id = bp and title = 'Contracte furnizori' and kind = 'database';
  for r in select * from (values
      (lu, 'Onorarii artiști', 7400000), (lu, 'Transport și cazare artiști', 900000),
      (prod, 'Scene și structuri', 1250000), (prod, 'Sunet, lumini și LED', 980000), (prod, 'Energie și generatoare', 420000),
      (prod, 'Garduri, porți și toalete', 380000), (prod, 'Logistică de site', 270000), (prod, 'Cazare echipe tehnice', 180000),
      (sec, 'Pază și control acces', 560000), (sec, 'Medical și ambulanță', 150000), (sec, 'Comunicații radio', 40000),
      (bar, 'Personal și consumabile baruri', 750000), (clean, 'Curățenie și deșeuri', 350000), (vol, 'Mese, tricouri și transport voluntari', 260000),
      (mk, 'Campanii online', 650000), (mk, 'Afișaj și presă', 380000), (mk, 'Producție video', 170000)) as x(team, nm, amt) loop
    k := k + 1;
    insert into public.budget_lines(event_id, team_id, name, amount, sort, created_by, created_at) values (bp, r.team, r.nm, r.amt, k, fin.id, now() - interval '60 days');
  end loop;
  -- the envelopes finance gave: each department's lines, with a reserve for production and security; approved 45 days ago
  update public.teams t set budget = public._dept_lines_sum(t.id) + case when t.id = prod then 70000 when t.id = sec then 50000 else 0 end where t.id = any (deps);
  update public.teams set budget_baseline = budget where id = any (deps);
  update public.budget_lines set baseline = amount where event_id = bp;
  insert into public.budget_plans(event_id, approved_at, approved_by, approved_name, total)
  values (bp, now() - interval '45 days', fin.id, fin.name, (select sum(budget) from public.teams where id = any (deps)));
  k := 0;
  for r in select * from (values
      ('Scene și structuri', 'Scena Pro SRL', 'Main Stage și Stage B, cu montaj și demontaj', 616000, 'Main Stage și Stage B', 'man', 9),
      ('Sunet, lumini și LED', 'Sound & Light Pro SRL', 'Sunet și lumini pentru toate scenele, cu echipa tehnică', 942000, null, 'vic', 30),
      ('Energie și generatoare', 'Electro Event SRL', 'Generatoare și distribuție, 5 zile și montajul', 186000, 'Generatoare și distribuție', 'vic', 28),
      ('Garduri, porți și toalete', 'Gard Mobil SRL', 'Garduri, porți și culoare de acces', 74500, 'Garduri și porți', 'vic', 21),
      ('Garduri, porți și toalete', 'EcoSan Grup', 'Toalete ecologice, cu golire zilnică', 52000, 'Toalete ecologice', 'vic', 12),
      ('Pază și control acces', 'SecurPro SRL', 'Pază și control acces, 5 zile', 412000, 'Pază și control acces', 'ops', 26),
      ('Comunicații radio', 'RadioLink', 'Stații radio, 400 de bucăți, cu încărcătoare', 18600, 'Stații radio, 400 de bucăți', 'ops', 40),
      ('Campanii online', 'Meta și Google', 'Campania de iarnă: Early Bird și line-up', 85000, null, 'man', 20)) as x(line, sup, dsc, amt, row_title, who, ago) loop
    k := k + 1;
    select id into lid from public.budget_lines where event_id = bp and name = r.line;
    insert into public.purchase_orders(event_id, line_id, number, supplier, description, amount, doc_page, status, requested_by, requested_name, decided_by, decided_at, created_at)
    values (bp, lid, k, r.sup, r.dsc, r.amt, (select id from public.doc_pages where parent_id = cdb and title = r.row_title),
      'approved', case r.who when 'vic' then coalesce(vic.id, man.id) when 'ops' then ops.id else man.id end,
      case r.who when 'vic' then coalesce(vic.name, man.name) when 'ops' then ops.name else man.name end, fin.name, now() - (r.ago - 1) * interval '1 day', now() - r.ago * interval '1 day');
  end loop;
  -- the first invoices: advances, the radios paid, the winter campaign's first month
  -- VAT at 21%, except Meta's invoices from Ireland (reverse charge)
  insert into public.invoices(event_id, po_id, number, amount, vat, total, issued_on, due_on, status, received_by, received_name, confirmed_name, confirmed_at, paid_name, paid_on, created_at)
  select bp, o.id, x.num, x.amt, case when x.sup = 'Meta și Google' then 0 else round(x.amt * 0.21, 2) end, x.amt + case when x.sup = 'Meta și Google' then 0 else round(x.amt * 0.21, 2) end,
    current_date - x.ago, current_date - x.ago + 30, x.st, fin.id, fin.name,
    case when x.st in ('confirmed', 'paid') then x.conf end, case when x.st in ('confirmed', 'paid') then now() - (x.ago - 3) * interval '1 day' end,
    case when x.st = 'paid' then fin.name end, case when x.st = 'paid' then current_date - x.ago + 7 end, now() - x.ago * interval '1 day'
  from (values ('Electro Event SRL', 'EE-2026-1187', 55800, 'paid', 'Victor Enache', 14), ('SecurPro SRL', 'SP-26-0912', 82400, 'confirmed', 'Radu Ionescu', 9),
               ('RadioLink', 'RL 3305', 18600, 'paid', 'Radu Ionescu', 30), ('Meta și Google', 'MG-11-2026', 41200, 'paid', 'Andreea Marin', 12),
               ('Scena Pro SRL', 'SCP-0441', 184800, 'received', null, 2)) as x(sup, num, amt, st, conf, ago)
  join public.purchase_orders o on o.event_id = bp and o.supplier = x.sup;
  -- an order over its line, waiting for finance
  select id into lid from public.budget_lines where event_id = bp and name = 'Sunet, lumini și LED';
  insert into public.purchase_orders(event_id, line_id, number, supplier, description, amount, needed_by, status, requested_by, requested_name, created_at)
  values (bp, lid, k + 1, 'LED Vision SRL', 'Ecran LED suplimentar pentru Main Stage, 5 zile', 42000, date '2027-06-25', 'pending', coalesce(vic.id, man.id), coalesce(vic.name, man.name), now() - interval '5 hours')
  returning id into oid;
  insert into public.staff_requests(kind, event_id, requested_by, approver, action, title, note, deadline, created_at)
  values ('approval', bp, coalesce(vic.id, man.id), fin.id, jsonb_build_object('type', 'po_approve', 'po', oid, 'event', 'beach-please-2027'),
    'Comandă PO-' || lpad((k + 1)::text, 4, '0') || ': LED Vision SRL · 42.000 €', 'Peste linia „Sunet, lumini și LED” cu 4.000 €', now() + interval '43 hours', now() - interval '5 hours')
  returning id into rid;
  update public.purchase_orders set request_id = rid where id = oid;
  -- the moves since the approval: production's head inside his department
  insert into public.budget_moves(event_id, kind, from_team, from_line, from_name, to_team, to_line, to_name, amount, reason, requested_by, requested_name, created_at)
  select bp, 'inside', prod, a.id, a.name, prod, b.id, b.name, 30000, 'Al doilea generator de rezervă pentru Main Stage', coalesce(vic.id, man.id), coalesce(vic.name, man.name), now() - interval '20 days'
  from public.budget_lines a, public.budget_lines b where a.event_id = bp and a.name = 'Logistică de site' and b.event_id = bp and b.name = 'Energie și generatoare'
  returning id into mid;
  perform public._budget_move_apply(mid, coalesce(vic.name, man.name));
  update public.budget_moves set decided_at = created_at where id = mid;
  -- the line-up asked for marketing's poster money; finance approved it
  insert into public.budget_moves(event_id, kind, from_team, from_line, from_name, to_team, to_line, to_name, amount, reason, requested_by, requested_name, created_at)
  select bp, 'across', mk, a.id, a.name, lu, b.id, b.name, 40000, 'Zborurile artiștilor s-au scumpit după confirmarea datelor', bia.id, bia.name, now() - interval '11 days'
  from public.budget_lines a, public.budget_lines b where a.event_id = bp and a.name = 'Afișaj și presă' and b.event_id = bp and b.name = 'Transport și cazare artiști'
  returning id into mid;
  perform public._budget_move_apply(mid, fin.name);
  update public.budget_moves set decided_at = now() - interval '10 days' where id = mid;
  -- security asks production's reserve for a second ambulance: waiting for finance
  insert into public.budget_moves(event_id, kind, from_team, to_team, to_line, to_name, amount, reason, requested_by, requested_name, created_at)
  select bp, 'across', prod, sec, b.id, b.name, 25000, 'A doua ambulanță pentru nopțile de vineri și sâmbătă', ops.id, ops.name, now() - interval '3 hours'
  from public.budget_lines b where b.event_id = bp and b.name = 'Medical și ambulanță'
  returning id into mid;
  insert into public.staff_requests(kind, event_id, requested_by, approver, action, title, note, deadline, created_at)
  values ('approval', bp, ops.id, fin.id, jsonb_build_object('type', 'budget_move', 'move', mid, 'event', 'beach-please-2027'),
    'Mutare de buget: 25.000 € → „Medical și ambulanță” · Securitate și acces', 'A doua ambulanță pentru nopțile de vineri și sâmbătă', now() + interval '45 hours', now() - interval '3 hours')
  returning id into rid;
  update public.budget_moves set request_id = rid where id = mid;
  return jsonb_build_object('ok', true, 'lines', (select count(*) from public.budget_lines where event_id = bp), 'orders', k + 1,
    'departments', array_length(deps, 1), 'moves', (select count(*) from public.budget_moves where event_id = bp));
end $$;
revoke execute on function public._uan_budget_seed() from public, anon, authenticated;
