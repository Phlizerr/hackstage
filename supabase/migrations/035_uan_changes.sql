-- UAN: see every department, change your own, propose elsewhere; one history per department (13 Dec 2026, step 7 of the plan,
-- after the festival team's feedback: "block people from other departments from making changes in the docs and in the plans
-- of other departments without the request to the team manager or head, so the approval goes through someone first").
-- Reading is wide: a team's pages open for everyone on the edition (private pages and information classes still apply, 023).
-- Changing is the department's: a team page is edited by its leads (and the leads above them), whoever runs the edition, the
-- owner, shares, and, when the page lets members edit, the department's people (not everyone who can read it); a team's plan
-- steps are changed by its leads and whoever runs the edition (027), and ticked by their assignee, their author or the
-- department's people of the step's role. Anyone else proposes: a change to a page (doc_suggestions: the whole proposed page,
-- shown as a difference), a new date, person or removal for a team's step, a new task for a team; the team's nearest lead
-- decides (else a manager who runs the edition, else the owner), through the same requests as every approval, so Home and
-- Telegram buttons work. An accepted page proposal becomes a version that names both people; the plan changes run with the
-- approver's own rights. Every change to a department's pages, plan, money, contracts, invoices and decisions is written to
-- dept_log (by triggers, so nothing is forgotten), with who did it and who approved it; dept_history reads it with the
-- reader's rights. Redefines `_staff` (014: it now also tells the triggers who acts, `uan.actor`), `_doc_in_scope` and
-- `_doc_edits` (023), `console_task` and `console_step_state` (027), `_request_custom` and `_request_json` (034/033).

-- ---------------------------------------------------------------- who acts: every screen function resolves its session through _staff
create or replace function public._staff(p_session text)
returns public.staff language plpgsql volatile security definer set search_path = public as $$
declare s public.staff;
begin
  select st.* into s from public.staff st join public.staff_sessions ss on ss.staff_id = st.id
  where ss.token = p_session and st.active and (ss.expires_at is null or ss.expires_at > now());
  if s.id is not null then perform set_config('uan.actor', s.id::text, true); end if;
  return s;
end $$;
create or replace function public._actor_name()
returns text language sql stable security definer set search_path = public as $$
  select name from public.staff where id::text = nullif(current_setting('uan.actor', true), '')
$$;

-- ---------------------------------------------------------------- read wide, change your own
create or replace function public._dept_member(s public.staff, p_dept uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.team_members m where m.staff_id = s.id and m.team_id in (select public._team_tree(p_dept)))
$$;
-- in scope (redefined from 023): a team's page opens for everyone on the edition
create or replace function public._doc_in_scope(s public.staff, p public.doc_pages)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and case
    when p.event_id is not null then public._sees_event(s, p.event_id)
    else true end
$$;
-- edits (redefined from 023): a team's page is its department's
create or replace function public._doc_edits(s public.staff, p public.doc_pages)
returns boolean language sql stable security definer set search_path = public as $$
  select public._doc_sees(s, p) and (s.role = 'owner' or p.created_by = s.id
    or (p.event_id is not null and public._runs_event(s, p.event_id))
    or (p.team_id is not null and public._leads_team(s, p.team_id))
    or public._doc_shared(s, p.id, true)
    or (p.members_edit and p.visibility = 'scope' and case
          when p.team_id is not null then public._dept_member(s, public._dept_of(p.team_id))
          else public._doc_in_scope(s, p) end))
$$;

-- console_task (redefined from 027): a team's step is ticked by the department's people of its role, not by anyone of that role
create or replace function public.console_task(p_session text, p_slug text, p_key text, p_done boolean, p_assignee uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; d record; r text; nm text; c public.event_steps; cid uuid; cur uuid; author uuid; ttl text; lead boolean := false; mine boolean := true;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if p_key like 'c-%' then
    begin cid := substr(p_key, 3)::uuid; exception when others then return public._err('bad_request'); end;
    select * into c from public.event_steps where id = cid and event_id = e.id;
    if not found then return public._err('bad_request'); end if;
    r := c.role; cur := c.assignee; ttl := c.title; author := c.created_by_id;
    lead := c.team_id is not null and public._leads_team(s, c.team_id);
    mine := c.team_id is null or public._dept_member(s, public._dept_of(c.team_id));
  else
    select * into d from public._plan_def() x where x.key = p_key and public._scale(e) = any (x.scales);
    if not found then return public._err('bad_request'); end if;
    r := case when public._scale(e) = 'small' then coalesce(d.role_small, d.role) else d.role end;
    select assignee into cur from public.event_tasks where event_id = e.id and key = p_key;
    ttl := d.title;
  end if;
  if not (public._runs_event(s, e.id) or (s.role = r and mine) or coalesce(cur = s.id, false) or coalesce(author = s.id, false) or lead) then
    perform public._audit(s.name, s.role, 'Încercare bifare pas', e.name || ': ' || ttl, 'denied');
    return public._err('permission_denied');
  end if;
  if p_assignee is not null then
    if not (public._runs_event(s, e.id) or (lead and exists (select 1 from public.team_members m where m.staff_id = p_assignee and m.team_id in (select public._team_tree(c.team_id))))) then
      return public._err('permission_denied');
    end if;
    select name into nm from public.staff st where st.id = p_assignee
      and (st.role in ('owner', 'finance') or exists (select 1 from public.event_staff es where es.event_id = e.id and es.staff_id = st.id));
    if nm is null then return public._err('bad_request'); end if;
  end if;
  perform set_config('uan.actor', s.id::text, true);
  if p_key like 'c-%' then
    update public.event_steps set done = coalesce(p_done, done),
      done_by = case when p_done is null then done_by when p_done then s.name end,
      done_at = case when p_done is null then done_at when p_done then now() end,
      assignee = coalesce(p_assignee, assignee),
      role = case when p_assignee is not null then (select role from public.staff where id = p_assignee) else role end
    where id = c.id;
  else
    insert into public.event_tasks as et (event_id, key, done, done_by, done_at, assignee, updated_at)
    values (e.id, p_key, coalesce(p_done, false), case when p_done then s.name end, case when p_done then now() end, p_assignee, now())
    on conflict (event_id, key) do update set
      done = coalesce(p_done, et.done),
      done_by = case when p_done is null then et.done_by when p_done then s.name end,
      done_at = case when p_done is null then et.done_at when p_done then now() end,
      assignee = coalesce(p_assignee, et.assignee),
      updated_at = now();
  end if;
  perform public._audit(s.name, s.role, case when p_assignee is not null then 'Pas încredințat' when p_done then 'Pas bifat' else 'Pas debifat' end,
    e.name || ': ' || ttl || coalesce(' → ' || nm, ''), 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- console_step_state (redefined from 027): the same guard
create or replace function public.console_step_state(p_session text, p_slug text, p_key text, p_state text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; st text := nullif(p_state, ''); c public.event_steps;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if st is not null and st not in ('doing', 'blocked') then return public._err('bad_request'); end if;
  if p_key like 'c-%' then
    select * into c from public.event_steps where id::text = substr(p_key, 3) and event_id = e.id;
    if c.id is null then return public._err('bad_request'); end if;
    if not (public._runs_event(s, e.id) or (s.role = c.role and (c.team_id is null or public._dept_member(s, public._dept_of(c.team_id))))
            or coalesce(c.assignee = s.id, false) or coalesce(c.created_by_id = s.id, false) or (c.team_id is not null and public._leads_team(s, c.team_id))) then return public._err('permission_denied'); end if;
    update public.event_steps set state = st where id = c.id;
  else
    if not exists (select 1 from public._plan_def() x where x.key = p_key) then return public._err('bad_request'); end if;
    if not (public._runs_event(s, e.id) or exists (select 1 from public._plan_def() x where x.key = p_key and (x.role = s.role or x.role_small = s.role))
            or exists (select 1 from public.event_tasks t where t.event_id = e.id and t.key = p_key and t.assignee = s.id)) then return public._err('permission_denied'); end if;
    insert into public.event_tasks as et (event_id, key, done, state, updated_at) values (e.id, p_key, false, st, now())
    on conflict (event_id, key) do update set state = st, updated_at = now();
  end if;
  perform public._audit_ev(s.name, s.role, 'Stare pas', e.name || ': ' || p_key || ' → ' || coalesce(case st when 'doing' then 'în lucru' else 'blocat' end, 'fără stare'), 'allowed', e.id, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- the department's history
create table if not exists public.dept_log (
  id bigserial primary key,
  event_id uuid not null references public.events(id) on delete cascade,
  dept_id uuid references public.teams(id) on delete cascade,
  team_id uuid references public.teams(id) on delete set null,
  kind text not null check (kind in ('page', 'plan', 'budget', 'contract', 'invoice', 'decision', 'proposal')),
  ref text, link text,
  title text not null, detail text,
  by_name text, approved_name text,
  at timestamptz not null default now()
);
create index if not exists dept_log_dept_idx on public.dept_log(dept_id, at desc);
alter table public.dept_log enable row level security;
-- written once: nobody rewrites a line of it (reset-demo empties it with nh.audit_wipe, like the audit log)
create or replace function public._dept_log_guard()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('nh.audit_wipe', true), '') <> 'on' then raise exception 'dept_log is append-only'; end if;
  return coalesce(new, old);
end $$;
drop trigger if exists dept_log_guard on public.dept_log;
create trigger dept_log_guard before update on public.dept_log for each row execute function public._dept_log_guard();

create or replace function public._dlog(p_event uuid, p_team uuid, p_kind text, p_ref text, p_link text, p_title text, p_detail text, p_by text, p_approved text, p_at timestamptz default null)
returns void language sql security definer set search_path = public as $$
  insert into public.dept_log(event_id, dept_id, team_id, kind, ref, link, title, detail, by_name, approved_name, at)
  select p_event, public._dept_of(p_team), p_team, p_kind, p_ref, p_link, left(p_title, 300), left(p_detail, 600), split_part(p_by, ' ·', 1),
    nullif(nullif(split_part(coalesce(p_approved, ''), ' ·', 1), ''), split_part(coalesce(p_by, ''), ' ·', 1)), coalesce(p_at, now())
  where p_event is not null and p_team is not null
$$;
create or replace function public._first(t text) returns text language sql immutable as $$ select nullif(split_part(coalesce(t, ''), ' ·', 1), '') $$;
create or replace function public._dday(d date) returns text language sql immutable as $$ select to_char(d, 'DD.MM.YYYY') $$;

-- a page of a team saved: one line per version (one person's saves within 10 minutes are one version, 023)
create or replace function public._log_doc_version()
returns trigger language plpgsql security definer set search_path = public as $$
declare p public.doc_pages;
begin
  select * into p from public.doc_pages where id = new.page_id;
  if p.team_id is null or p.event_id is null or p.kind <> 'page' then return new; end if;
  perform public._dlog(p.event_id, p.team_id, 'page', p.id::text, '#/docs/' || p.id, 'Pagina „' || coalesce(nullif(new.title, ''), 'Fără titlu') || '”',
    case when new.version = 1 then 'creată' else 'versiunea ' || new.version end || coalesce(' · ' || nullif(new.note, 'creat'), ''),
    new.by_name, nullif(current_setting('uan.approved_by', true), ''), new.at);
  return new;
end $$;
drop trigger if exists doc_versions_log on public.doc_versions;
create trigger doc_versions_log after insert on public.doc_versions for each row execute function public._log_doc_version();

-- a team's plan step: created, changed (date, person, ticked, state, team), removed
create or replace function public._log_step()
returns trigger language plpgsql security definer set search_path = public as $$
declare r public.event_steps := coalesce(new, old); ch text[] := '{}'; by_ text := coalesce(nullif(current_setting('uan.proposed_by', true), ''), public._actor_name());
  apr text := case when nullif(current_setting('uan.proposed_by', true), '') is not null then public._actor_name() end;
  nm_old text; nm_new text;
begin
  if r.team_id is null and (tg_op <> 'UPDATE' or old.team_id is null) then return r; end if;
  if tg_op = 'INSERT' then
    ch := array['nouă' || coalesce(', dată lui ' || public._first((select name from public.staff where id = new.assignee)), '') || coalesce(', până pe ' || public._dday(new.due_on), '')];
    by_ := coalesce(by_, new.created_by);
  elsif tg_op = 'DELETE' then
    ch := array['scoasă'];
  else
    if new.title is distinct from old.title then ch := ch || ('titlu: „' || old.title || '” → „' || new.title || '”'); end if;
    if new.due_on is distinct from old.due_on then ch := ch || ('termen: ' || coalesce(public._dday(old.due_on), 'fără') || ' → ' || coalesce(public._dday(new.due_on), 'fără')); end if;
    if new.assignee is distinct from old.assignee then
      select public._first(name) into nm_old from public.staff where id = old.assignee;
      select public._first(name) into nm_new from public.staff where id = new.assignee;
      ch := ch || ('dată lui ' || coalesce(nm_new, 'nimeni') || coalesce(' (era ' || nm_old || ')', ''));
    end if;
    if new.done is distinct from old.done then ch := ch || case when new.done then 'bifată' else 'redeschisă' end; end if;
    if new.state is distinct from old.state then ch := ch || ('stare: ' || coalesce(case new.state when 'doing' then 'în lucru' when 'blocked' then 'blocată' end, 'fără')); end if;
    if new.team_id is distinct from old.team_id then ch := ch || ('mutată la ' || coalesce((select name from public.teams where id = new.team_id), 'ediție')); end if;
    if array_length(ch, 1) is null then return r; end if;
    if new.done and not old.done then by_ := coalesce(by_, new.done_by); end if;
  end if;
  perform public._dlog(r.event_id, coalesce(r.team_id, old.team_id), 'plan', r.id::text,
    '#/e/' || (select slug from public.events where id = r.event_id) || '/plan?step=c-' || r.id, 'Sarcina „' || r.title || '”', array_to_string(ch, ' · '), coalesce(by_, 'UAN'), apr);
  return r;
end $$;
drop trigger if exists event_steps_log on public.event_steps;
create trigger event_steps_log after insert or update or delete on public.event_steps for each row execute function public._log_step();

-- money: moves done, lines, the approval, envelopes while drafting
create or replace function public._log_move()
returns trigger language plpgsql security definer set search_path = public as $$
declare t uuid; txt text;
begin
  if new.status <> 'done' or old.status = 'done' then return new; end if;
  txt := coalesce(public._bud_side(new.from_name, new.from_team), 'buget nou') || ' → ' || coalesce(public._bud_side(new.to_name, new.to_team), 'scos din buget') || ' · ' || new.reason;
  for t in select distinct x from unnest(array[new.from_team, new.to_team]) x where x is not null loop
    perform public._dlog(new.event_id, t, 'budget', new.id::text, '#/e/' || (select slug from public.events where id = new.event_id) || '/buget',
      'Bani mutați: ' || public._bud_eur(new.amount), txt, new.requested_name, new.decided_name, coalesce(new.decided_at, now()));
  end loop;
  return new;
end $$;
drop trigger if exists budget_moves_log on public.budget_moves;
create trigger budget_moves_log after update of status on public.budget_moves for each row execute function public._log_move();

create or replace function public._log_line()
returns trigger language plpgsql security definer set search_path = public as $$
declare r public.budget_lines := coalesce(new, old); txt text;
begin
  if tg_op = 'INSERT' then txt := 'linie nouă · ' || public._bud_eur(new.amount);
  elsif tg_op = 'DELETE' then txt := 'scoasă';
  else
    -- after the approval an amount changes through a move, which is in the history already
    txt := concat_ws(' · ', case when new.name is distinct from old.name then 'redenumită din „' || old.name || '”' end,
      case when new.amount is distinct from old.amount and not public._bud_approved(new.event_id) then public._bud_eur(old.amount) || ' → ' || public._bud_eur(new.amount) end);
  end if;
  if coalesce(txt, '') = '' then return r; end if;
  perform public._dlog(r.event_id, r.team_id, 'budget', r.id::text, '#/e/' || (select slug from public.events where id = r.event_id) || '/buget',
    'Linia „' || r.name || '”', txt, coalesce(public._actor_name(), (select name from public.staff where id = r.created_by), 'UAN'), null, case when tg_op = 'INSERT' then new.created_at end);
  return r;
end $$;
drop trigger if exists budget_lines_log on public.budget_lines;
create trigger budget_lines_log after insert or update of name, amount or delete on public.budget_lines for each row execute function public._log_line();

create or replace function public._log_plan_approved()
returns trigger language plpgsql security definer set search_path = public as $$
declare t record;
begin
  for t in select id, budget from public.teams where event_id = new.event_id and parent_id is null and budget is not null loop
    perform public._dlog(new.event_id, t.id, 'budget', new.event_id::text, '#/e/' || (select slug from public.events where id = new.event_id) || '/buget',
      'Bugetul ediției aprobat', 'plafonul departamentului: ' || public._bud_eur(t.budget), new.approved_name, null, new.approved_at);
  end loop;
  return new;
end $$;
drop trigger if exists budget_plans_log on public.budget_plans;
create trigger budget_plans_log after insert on public.budget_plans for each row execute function public._log_plan_approved();

create or replace function public._log_envelope()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.parent_id is not null or new.budget is not distinct from old.budget or public._bud_approved(new.event_id) then return new; end if;
  perform public._dlog(new.event_id, new.id, 'budget', new.id::text, '#/e/' || (select slug from public.events where id = new.event_id) || '/buget',
    'Plafonul departamentului', coalesce(public._bud_eur(old.budget), 'fără') || ' → ' || coalesce(public._bud_eur(new.budget), 'fără'), coalesce(public._actor_name(), 'UAN'), null);
  return new;
end $$;
drop trigger if exists teams_budget_log on public.teams;
create trigger teams_budget_log after update of budget on public.teams for each row execute function public._log_envelope();

-- contracts and invoices
create or replace function public._log_contract()
returns trigger language plpgsql security definer set search_path = public as $$
declare tm uuid := (select team_id from public.budget_lines where id = new.line_id); txt text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  txt := case new.status when 'draft' then case when tg_op = 'INSERT' then 'ciornă' else 'înapoi la ciornă' end when 'pending' then 'trimis spre aprobare'
    when 'approved' then 'aprobat' when 'signed' then 'semnat' || coalesce(' pe ' || public._dday(new.signed_on), '') when 'cancelled' then 'anulat' end;
  perform public._dlog(new.event_id, tm, 'contract', new.id::text, '#/e/' || (select slug from public.events where id = new.event_id) || '/contracte?k=' || new.id,
    'Contract cu ' || new.supplier, txt || ' · ' || public._bud_eur(new.value), coalesce(public._actor_name(), new.created_name), null,
    case when tg_op = 'INSERT' then new.created_at end);
  return new;
end $$;
drop trigger if exists contracts_log on public.contracts;
create trigger contracts_log after insert or update of status on public.contracts for each row execute function public._log_contract();

create or replace function public._log_invoice()
returns trigger language plpgsql security definer set search_path = public as $$
declare o public.purchase_orders; tm uuid; txt text; by_ text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  select * into o from public.purchase_orders where id = new.po_id;
  select team_id into tm from public.budget_lines where id = o.line_id;
  txt := case when tg_op = 'INSERT' then 'primită' || case when new.source = 'document' then ' din document' else '' end
    else case new.status when 'confirmed' then 'livrare confirmată' when 'paid' then 'plătită' || coalesce(' pe ' || public._dday(new.paid_on), '') when 'rejected' then 'respinsă' else new.status end end;
  by_ := case when tg_op = 'INSERT' then new.received_name when new.status = 'confirmed' then new.confirmed_name when new.status = 'paid' then new.paid_name end;
  perform public._dlog(new.event_id, tm, 'invoice', new.id::text, '#/e/' || (select slug from public.events where id = new.event_id) || '/facturi',
    'Factura ' || new.number || ' · ' || o.supplier, txt || ' · ' || public._bud_eur(new.amount) || ' · ' || public._po_label(o), coalesce(by_, public._actor_name(), 'UAN'), null,
    case when tg_op = 'INSERT' then new.created_at end);
  return new;
end $$;
drop trigger if exists invoices_log on public.invoices;
create trigger invoices_log after insert or update of status on public.invoices for each row execute function public._log_invoice();

-- decisions: taken, withdrawn
create or replace function public._log_decision()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.team_id is null or new.event_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.withdrawn_at is not distinct from old.withdrawn_at then return new; end if;
  perform public._dlog(new.event_id, new.team_id, 'decision', new.id::text, case when new.page_id is not null then '#/docs/' || new.page_id || '?b=' || new.block_id end,
    'Decizie: ' || left(regexp_replace(new.body, '<[^>]+>', '', 'g'), 160),
    case when tg_op = 'UPDATE' and new.withdrawn_at is not null then 'retrasă' when tg_op = 'UPDATE' then 'din nou în vigoare'
      else 'luată' || coalesce(' de ' || public._first(new.decided_name), '') || case when new.source = 'telegram' then ' · Telegram' else ' · pe o pagină' end end,
    coalesce(public._actor_name(), new.decided_name), null, case when tg_op = 'INSERT' then new.decided_at end);
  return new;
end $$;
drop trigger if exists doc_decisions_log on public.doc_decisions;
create trigger doc_decisions_log after insert or update of withdrawn_at on public.doc_decisions for each row execute function public._log_decision();

-- ---------------------------------------------------------------- who decides a proposal
-- for a team: its nearest lead going up, else a manager who runs the edition, else the owner (never the one who asks)
create or replace function public._team_approver(p_team uuid, p_not uuid)
returns uuid language sql stable security definer set search_path = public as $$
  with recursive up as (select id, parent_id, event_id, 0 as d from public.teams where id = p_team
    union all select t.id, t.parent_id, t.event_id, up.d + 1 from public.teams t join up on t.id = up.parent_id)
  select coalesce(
    (select m.staff_id from up join public.team_members m on m.team_id = up.id and m.lead join public.staff st on st.id = m.staff_id
      where st.active and m.staff_id is distinct from p_not order by up.d, st.name limit 1),
    (select es.staff_id from public.event_staff es join public.staff st on st.id = es.staff_id
      where es.event_id = (select event_id from public.teams where id = p_team) and st.role = 'manager' and st.active and st.id is distinct from p_not order by st.created_at limit 1),
    (select id from public.staff where role = 'owner' and active order by created_at limit 1))
$$;
-- for a page: its team's, else its author, else a manager who runs its edition, else the owner
create or replace function public._doc_approver(p public.doc_pages, p_not uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select case when p.team_id is not null then public._team_approver(p.team_id, p_not) else coalesce(
    (select id from public.staff where id = p.created_by and active and id is distinct from p_not),
    (select es.staff_id from public.event_staff es join public.staff st on st.id = es.staff_id
      where es.event_id = p.event_id and st.role = 'manager' and st.active and st.id is distinct from p_not order by st.created_at limit 1),
    (select id from public.staff where role = 'owner' and active order by created_at limit 1)) end
$$;

-- ---------------------------------------------------------------- proposals on pages
create table if not exists public.doc_suggestions (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.doc_pages(id) on delete cascade,
  base_version int not null,
  title text not null,
  content jsonb not null,
  note text,
  by_staff uuid references public.staff(id) on delete set null, by_name text,
  approver uuid references public.staff(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'withdrawn', 'stale')),
  request_id uuid references public.staff_requests(id) on delete set null,
  decided_name text, decided_at timestamptz, decided_note text, applied_version int,
  created_at timestamptz not null default now()
);
create index if not exists doc_suggestions_page_idx on public.doc_suggestions(page_id, created_at desc);
alter table public.doc_suggestions enable row level security;

create or replace function public.docs_suggest(p_session text, p_id uuid, p_base int, p_title text, p_content jsonb, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; apr uuid; sid uuid; rid uuid; ttl text := left(btrim(coalesce(p_title, '')), 200); nt text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or p.archived_at is not null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if p.kind <> 'page' or jsonb_typeof(p_content) <> 'array' then return public._err('bad_input'); end if;
  if public._doc_edits(s, p) then return public._err('can_edit'); end if;
  if p.version <> p_base then return jsonb_build_object('ok', false, 'error', 'changed_meanwhile', 'version', p.version, 'by', p.updated_name, 'at', p.updated_at); end if;
  if p.content = p_content and p.title = ttl then return public._err('unchanged'); end if;
  -- a new proposal from the same person replaces their open one
  update public.staff_requests set status = 'declined', decided_by = s.name, decided_at = now(), result = jsonb_build_object('note', 'înlocuită de o propunere nouă')
    where status = 'open' and id in (select request_id from public.doc_suggestions where page_id = p.id and by_staff = s.id and status = 'pending');
  update public.doc_suggestions set status = 'withdrawn', decided_name = s.name, decided_at = now() where page_id = p.id and by_staff = s.id and status = 'pending';
  apr := public._doc_approver(p, s.id);
  insert into public.doc_suggestions(page_id, base_version, title, content, note, by_staff, by_name, approver)
  values (p.id, p.version, ttl, p_content, nt, s.id, s.name, apr) returning id into sid;
  insert into public.staff_requests(kind, event_id, requested_by, approver, action, title, note, deadline)
  values ('approval', p.event_id, s.id, apr, jsonb_build_object('type', 'doc_suggest', 'suggestion', sid, 'page', p.id),
    'Propunere pe pagina „' || coalesce(nullif(p.title, ''), 'Fără titlu') || '”', nt, now() + interval '72 hours') returning id into rid;
  update public.doc_suggestions set request_id = rid where id = sid;
  -- the approver's notification opens the page with the difference
  update public.notifications set link = '#/docs/' || p.id || '?sug=' || sid where request_id = rid;
  perform public._dlog(p.event_id, p.team_id, 'proposal', sid::text, '#/docs/' || p.id || '?sug=' || sid, 'Propunere pe pagina „' || coalesce(nullif(p.title, ''), 'Fără titlu') || '”',
    'trimisă lui ' || public._first((select name from public.staff where id = apr)) || coalesce(' · ' || nt, ''), s.name, null);
  perform public._audit_ev(s.name, s.role, 'Propunere pe o pagină', coalesce(p.title, ''), 'allowed', p.event_id);
  return jsonb_build_object('ok', true, 'id', sid, 'approver', public._first((select name from public.staff where id = apr)));
end $$;

create or replace function public.docs_suggest_withdraw(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; g public.doc_suggestions;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into g from public.doc_suggestions where id = p_id for update;
  if g.id is null or g.by_staff is distinct from s.id then return public._err('not_found'); end if;
  if g.status <> 'pending' then return public._err('request_closed'); end if;
  update public.doc_suggestions set status = 'withdrawn', decided_name = s.name, decided_at = now() where id = g.id;
  update public.staff_requests set status = 'declined', decided_by = s.name, decided_at = now(), result = jsonb_build_object('note', 'retrasă') where id = g.request_id and status = 'open';
  return jsonb_build_object('ok', true);
end $$;

-- the approver's decision (console_request_decide, from the page, Home or Telegram): accepted, it is a new version naming both
create or replace function public._doc_suggest_decide(s public.staff, r public.staff_requests, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.doc_suggestions; p public.doc_pages; nv int;
begin
  select * into g from public.doc_suggestions where id::text = r.action->>'suggestion' for update;
  if g.id is null or g.status <> 'pending' then return public._err('request_closed'); end if;
  select * into p from public.doc_pages where id = g.page_id for update;
  if p.id is null or p.archived_at is not null then return public._err('not_found'); end if;
  if not p_approve then
    update public.doc_suggestions set status = 'declined', decided_name = s.name, decided_at = now(), decided_note = r.result->>'note' where id = g.id;
    perform public._dlog(p.event_id, p.team_id, 'proposal', g.id::text, '#/docs/' || p.id, 'Propunere pe pagina „' || coalesce(nullif(p.title, ''), 'Fără titlu') || '”',
      'refuzată', g.by_name, s.name);
    return jsonb_build_object('ok', true);
  end if;
  -- the page moved on since: the proposal no longer fits; its author proposes again on the new version
  if p.version <> g.base_version then
    update public.doc_suggestions set status = 'stale', decided_name = s.name, decided_at = now() where id = g.id;
    return jsonb_build_object('ok', false, 'error', 'changed_meanwhile', 'version', p.version);
  end if;
  nv := p.version + 1;
  perform set_config('uan.approved_by', s.name, true);
  insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, note)
  values (p.id, nv, g.title, g.content, g.by_staff, g.by_name, 'propusă de ' || public._first(g.by_name) || ', aprobată de ' || public._first(s.name));
  update public.doc_pages set title = g.title, content = g.content, version = nv, updated_by = g.by_staff, updated_name = g.by_name, updated_at = now() where id = p.id;
  perform set_config('uan.approved_by', '', true);
  update public.doc_suggestions set status = 'accepted', decided_name = s.name, decided_at = now(), applied_version = nv where id = g.id;
  perform public._audit_ev(s.name, s.role, 'Propunere acceptată', coalesce(p.title, '') || ' · v' || nv || ' · ' || public._first(g.by_name), 'allowed', p.event_id);
  return jsonb_build_object('ok', true, 'version', nv);
end $$;

-- a page's proposals, as the person may see them (the proposer, the approver, the page's editors)
create or replace function public.docs_proposals(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; ed boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  ed := public._doc_edits(s, p);
  return jsonb_build_object('ok', true,
    'can_propose', not ed and p.kind = 'page' and p.archived_at is null,
    'approver', case when not ed then public._first((select name from public.staff where id = public._doc_approver(p, s.id))) end,
    'list', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'by', public._first(g.by_name), 'at', g.created_at, 'note', g.note, 'base', g.base_version, 'status', g.status,
        'mine', g.by_staff = s.id, 'approver', public._first((select name from public.staff where id = g.approver)),
        'request', case when g.status = 'pending' and (g.approver = s.id or s.role = 'owner') then g.request_id end,
        'decided_by', public._first(g.decided_name), 'decided_at', g.decided_at, 'version', g.applied_version) order by (g.status = 'pending') desc, g.created_at desc), '[]'::jsonb)
      from (select * from public.doc_suggestions g0 where g0.page_id = p.id and (g0.by_staff = s.id or g0.approver = s.id or ed or s.role = 'owner') order by g0.created_at desc limit 20) g));
end $$;
create or replace function public.docs_suggestion(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; g public.doc_suggestions; p public.doc_pages;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into g from public.doc_suggestions where id = p_id;
  select * into p from public.doc_pages where id = g.page_id;
  if g.id is null or not public._doc_sees(s, p) or not (g.by_staff = s.id or g.approver = s.id or public._doc_edits(s, p) or s.role = 'owner') then return public._err('not_found'); end if;
  return jsonb_build_object('ok', true, 'title', g.title, 'content', g.content, 'base', g.base_version, 'page_version', p.version);
end $$;

-- ---------------------------------------------------------------- proposals on a team's plan
create or replace function public.step_propose(p_session text, p_slug text, p_key text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; c public.event_steps; apr uuid; rid uuid; due date; who uuid; rm boolean := coalesce((p->>'remove')::boolean, false);
  nt text := nullif(left(btrim(coalesce(p->>'note', '')), 300), ''); act jsonb; what text[] := '{}';
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  select * into c from public.event_steps where 'c-' || id = p_key and event_id = e.id;
  if c.id is null or c.team_id is null then return public._err('bad_request'); end if;
  if public._runs_event(s, e.id) or public._leads_team(s, c.team_id) then return public._err('can_apply'); end if;
  begin due := nullif(p->>'due_on', '')::date; who := nullif(p->>'assignee', '')::uuid; exception when others then return public._err('bad_request'); end;
  if who is not null and not exists (select 1 from public.staff st where st.id = who and st.active
      and (st.role in ('owner', 'finance') or exists (select 1 from public.event_staff es where es.event_id = e.id and es.staff_id = st.id))) then return public._err('bad_request'); end if;
  if not rm and due is null and who is null then return public._err('bad_request'); end if;
  act := jsonb_build_object('type', 'step_change', 'event', e.slug, 'step', c.id, 'key', p_key, 'remove', rm, 'due_on', due, 'assignee', who);
  if rm then what := what || 'să fie scoasă'::text; end if;
  if due is not null then what := what || ('termen ' || public._dday(due)); end if;
  if who is not null then what := what || ('dată lui ' || public._first((select name from public.staff where id = who))); end if;
  apr := public._team_approver(c.team_id, s.id);
  insert into public.staff_requests(kind, event_id, requested_by, approver, action, title, note, deadline)
  values ('approval', e.id, s.id, apr, act, 'Schimbare propusă: „' || c.title || '”', nt, now() + interval '72 hours') returning id into rid;
  update public.notifications set link = '#/e/' || e.slug || '/echipe/' || c.team_id where request_id = rid;
  perform public._dlog(e.id, c.team_id, 'proposal', rid::text, '#/e/' || e.slug || '/echipe/' || c.team_id, 'Propunere: sarcina „' || c.title || '”',
    array_to_string(what, ' · ') || ' · trimisă lui ' || public._first((select name from public.staff where id = apr)) || coalesce(' · ' || nt, ''), s.name, null);
  return jsonb_build_object('ok', true, 'id', rid, 'approver', public._first((select name from public.staff where id = apr)));
end $$;

create or replace function public.task_propose(p_session text, p_team uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; tm public.teams; e public.events; apr uuid; rid uuid; due date; who uuid; ttl text := left(btrim(coalesce(p->>'title', '')), 200);
  nt text := nullif(left(btrim(coalesce(p->>'note', '')), 300), '');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into tm from public.teams where id = p_team;
  select * into e from public.events where id = tm.event_id;
  if tm.id is null or not public._sees_event(s, e.id) then return public._err('not_found'); end if;
  if public._runs_event(s, e.id) or public._leads_team(s, tm.id) then return public._err('can_apply'); end if;
  if length(ttl) < 3 then return public._err('bad_request'); end if;
  begin due := nullif(p->>'due_on', '')::date; who := nullif(p->>'assignee', '')::uuid; exception when others then return public._err('bad_request'); end;
  if who is not null and not exists (select 1 from public.team_members m where m.staff_id = who and m.team_id in (select public._team_tree(tm.id))) then return public._err('not_in_team'); end if;
  apr := public._team_approver(tm.id, s.id);
  insert into public.staff_requests(kind, event_id, requested_by, approver, action, title, note, deadline)
  values ('approval', e.id, s.id, apr, jsonb_build_object('type', 'task_new', 'event', e.slug, 'team', tm.id, 'title', ttl, 'assignee', who, 'due_on', due),
    'Sarcină propusă pentru ' || tm.name || ': „' || ttl || '”', nt, now() + interval '72 hours') returning id into rid;
  update public.notifications set link = '#/e/' || e.slug || '/echipe/' || tm.id where request_id = rid;
  perform public._dlog(e.id, tm.id, 'proposal', rid::text, '#/e/' || e.slug || '/echipe/' || tm.id, 'Propunere: sarcină nouă „' || ttl || '”',
    'trimisă lui ' || public._first((select name from public.staff where id = apr)) || coalesce(' · ' || nt, ''), s.name, null);
  return jsonb_build_object('ok', true, 'id', rid, 'approver', public._first((select name from public.staff where id = apr)));
end $$;

-- approving runs the change with the approver's own rights (a one-minute session of theirs, as Telegram's buttons do)
create or replace function public._plan_proposal_decide(s public.staff, r public.staff_requests, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text; res jsonb := jsonb_build_object('ok', true); a jsonb := r.action; who text := (select name from public.staff where id = r.requested_by); tm uuid;
begin
  tm := coalesce((select team_id from public.event_steps where id::text = a->>'step'), nullif(a->>'team', '')::uuid);
  if not p_approve then
    perform public._dlog(r.event_id, tm, 'proposal', r.id::text, null, case when a->>'type' = 'task_new' then 'Propunere: sarcină nouă „' || (a->>'title') || '”' else r.title end,
      'refuzată', who, s.name);
    return res;
  end if;
  tok := public._tg_session(s.id);
  perform set_config('uan.proposed_by', coalesce(who, ''), true);
  if a->>'type' = 'task_new' then
    -- no one named: the lead who accepts it takes it, to give it out
    res := public.console_team_task_add(tok, (a->>'team')::uuid, a->>'title', coalesce(nullif(a->>'assignee', '')::uuid, s.id), nullif(a->>'due_on', '')::date);
  else
    if not exists (select 1 from public.event_steps where id::text = a->>'step') then return public._err('request_closed'); end if;
    if coalesce((a->>'remove')::boolean, false) then res := public.console_step_remove(tok, a->>'event', a->>'key');
    else
      if nullif(a->>'due_on', '') is not null then res := public.console_step_due(tok, a->>'event', a->>'key', (a->>'due_on')::date); end if;
      if coalesce((res->>'ok')::boolean, false) and nullif(a->>'assignee', '') is not null then res := public.console_task(tok, a->>'event', a->>'key', null, (a->>'assignee')::uuid); end if;
    end if;
  end if;
  perform set_config('uan.proposed_by', '', true);
  delete from public.staff_sessions where token = tok;
  return res;
end $$;

-- ---------------------------------------------------------------- requests (redefined from 034 / 033): proposals, and how they read
create or replace function public._request_custom(s public.staff, r public.staff_requests, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return case r.action->>'type'
    when 'po_approve' then public._po_decide(s, r, p_approve)
    when 'artist_offer' then public._artist_offer_decide(s, r, p_approve)
    when 'budget_move' then public._budget_move_decide(s, r, p_approve)
    when 'doc_suggest' then public._doc_suggest_decide(s, r, p_approve)
    when 'step_change' then public._plan_proposal_decide(s, r, p_approve)
    when 'task_new' then public._plan_proposal_decide(s, r, p_approve)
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
    'link', case r.action->>'type'
        when 'doc_suggest' then '#/docs/' || (r.action->>'page') || '?sug=' || (r.action->>'suggestion')
        when 'step_change' then (select '#/e/' || (r.action->>'event') || '/echipe/' || c.team_id from public.event_steps c where c.id::text = r.action->>'step')
        when 'task_new' then '#/e/' || (r.action->>'event') || '/echipe/' || (r.action->>'team')
        when 'budget_move' then '#/e/' || (select slug from public.events where id = r.event_id) || '/buget'
        when 'po_approve' then '#/e/' || (select slug from public.events where id = r.event_id) || '/comenzi?po=' || (r.action->>'po') end,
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
      when r.kind = 'approval' and r.action->>'type' = 'doc_suggest' then
        (select jsonb_build_object('before', 'v' || g.base_version, 'after', 'propunerea lui ' || public._first(g.by_name)) from public.doc_suggestions g where g.id::text = r.action->>'suggestion')
      when r.kind = 'approval' and r.action->>'type' = 'step_change' then
        (select jsonb_build_object('before', concat_ws(' · ', 'termen ' || coalesce(public._dday(c.due_on), 'fără'), 'dată lui ' || coalesce(public._first((select name from public.staff where id = c.assignee)), 'nimeni')),
          'after', case when (r.action->>'remove')::boolean then 'scoasă' else concat_ws(' · ', 'termen ' || public._dday(nullif(r.action->>'due_on', '')::date),
            'dată lui ' || public._first((select name from public.staff where id::text = r.action->>'assignee'))) end)
         from public.event_steps c where c.id::text = r.action->>'step')
      when r.kind = 'approval' and r.action->>'type' = 'task_new' then
        jsonb_build_object('before', 'fără', 'after', concat_ws(' · ', r.action->>'title', 'dată lui ' || public._first((select name from public.staff where id::text = r.action->>'assignee')),
          'până pe ' || public._dday(nullif(r.action->>'due_on', '')::date)))
      when r.kind = 'approval' and r.action is not null then public._action_describe(r.action) end)
$$;

-- ---------------------------------------------------------------- reading a department's history
create or replace function public.dept_history(p_session text, p_team uuid, p_kind text default null, p_limit int default 200)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; tm public.teams; dp uuid; money boolean; lines boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into tm from public.teams where id = p_team;
  if tm.id is null or not public._sees_event(s, tm.event_id) then return public._err('not_found'); end if;
  dp := public._dept_of(tm.id);
  -- money as the budget shows it: moves and lines to the department's people, contracts and invoices to who keeps them
  lines := public._dept_reads_lines(s, dp);
  money := public._bud_all(s, tm.event_id) or public._dept_leads_any(s, dp);
  return jsonb_build_object('ok', true, 'dept', (select name from public.teams where id = dp), 'here', dp = tm.id, 'money', lines,
    -- what waits for a decision in the department: proposals on its pages and plan, money moves (to the approver, the one who asked, its leads, who runs)
    'pending', (select coalesce(jsonb_agg(public._request_json(r) || jsonb_build_object('can_decide', r.approver = s.id or s.role = 'owner') order by r.created_at), '[]'::jsonb)
      from public.staff_requests r where r.status = 'open' and r.event_id = tm.event_id
        and (r.approver = s.id or r.requested_by = s.id or s.role = 'owner' or public._runs_event(s, tm.event_id) or public._dept_leads_any(s, dp))
        and case r.action->>'type'
          when 'step_change' then exists (select 1 from public.event_steps c where c.id::text = r.action->>'step' and public._dept_of(c.team_id) = dp)
          when 'task_new' then public._dept_of(nullif(r.action->>'team', '')::uuid) = dp
          when 'doc_suggest' then exists (select 1 from public.doc_pages p where p.id::text = r.action->>'page' and public._dept_of(p.team_id) = dp and public._doc_sees(s, p))
          when 'budget_move' then lines and exists (select 1 from public.budget_moves m where m.id::text = r.action->>'move' and dp in (m.from_team, m.to_team))
          else false end),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'title', l.title, 'detail', l.detail, 'by', l.by_name, 'approved', l.approved_name,
        'at', l.at, 'link', l.link, 'team', (select name from public.teams where id = l.team_id)) order by l.at desc, l.id desc), '[]'::jsonb)
      from (select * from public.dept_log l0 where l0.dept_id = dp and (p_kind is null or l0.kind = p_kind)
        and case l0.kind
          when 'page' then exists (select 1 from public.doc_pages p where p.id::text = l0.ref and public._doc_sees(s, p))
          when 'decision' then exists (select 1 from public.doc_decisions d left join public.doc_pages p on p.id = d.page_id
                                       where d.id::text = l0.ref and (d.page_id is null or public._doc_sees(s, p)))
          when 'proposal' then l0.link is null or l0.link not like '#/docs/%' or exists (select 1 from public.doc_pages p where l0.link like '#/docs/' || p.id || '%' and public._doc_sees(s, p))
          when 'budget' then lines
          when 'contract' then money
          when 'invoice' then money
          else true end
        order by l0.at desc, l0.id desc limit greatest(1, least(coalesce(p_limit, 200), 1000))) l));
end $$;

-- ---------------------------------------------------------------- the demo, and an existing database: the history rebuilt from what is on record
-- (service role only; run after the demo's seeds, so every line carries the time it really happened)
create or replace function public._dept_log_backfill(p_event uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform set_config('nh.audit_wipe', 'on', true);
  delete from public.dept_log where p_event is null or event_id = p_event;
  perform set_config('nh.audit_wipe', '', true);
  -- pages of teams: each version
  insert into public.dept_log(event_id, dept_id, team_id, kind, ref, link, title, detail, by_name, at)
  select p.event_id, public._dept_of(p.team_id), p.team_id, 'page', p.id::text, '#/docs/' || p.id, 'Pagina „' || coalesce(nullif(v.title, ''), 'Fără titlu') || '”',
    case when v.version = 1 then 'creată' else 'versiunea ' || v.version end || coalesce(' · ' || nullif(v.note, 'creat'), ''), public._first(v.by_name), v.at
  from public.doc_versions v join public.doc_pages p on p.id = v.page_id
  where p.team_id is not null and p.event_id is not null and p.kind = 'page' and (p_event is null or p.event_id = p_event);
  -- the teams' plan: created, ticked
  insert into public.dept_log(event_id, dept_id, team_id, kind, ref, link, title, detail, by_name, at)
  select c.event_id, public._dept_of(c.team_id), c.team_id, 'plan', c.id::text, '#/e/' || e.slug || '/plan?step=c-' || c.id, 'Sarcina „' || c.title || '”',
    'nouă' || coalesce(', dată lui ' || public._first((select name from public.staff where id = c.assignee)), '') || coalesce(', până pe ' || public._dday(c.due_on), ''),
    coalesce(public._first(c.created_by), 'UAN'), c.created_at
  from public.event_steps c join public.events e on e.id = c.event_id where c.team_id is not null and (p_event is null or c.event_id = p_event);
  insert into public.dept_log(event_id, dept_id, team_id, kind, ref, link, title, detail, by_name, at)
  select c.event_id, public._dept_of(c.team_id), c.team_id, 'plan', c.id::text, '#/e/' || e.slug || '/plan?step=c-' || c.id, 'Sarcina „' || c.title || '”', 'bifată',
    coalesce(public._first(c.done_by), 'UAN'), c.done_at
  from public.event_steps c join public.events e on e.id = c.event_id where c.team_id is not null and c.done and c.done_at is not null and (p_event is null or c.event_id = p_event);
  -- money
  insert into public.dept_log(event_id, dept_id, team_id, kind, ref, link, title, detail, by_name, at)
  select l.event_id, public._dept_of(l.team_id), l.team_id, 'budget', l.id::text, '#/e/' || e.slug || '/buget', 'Linia „' || l.name || '”', 'linie nouă · ' || public._bud_eur(coalesce(l.baseline, l.amount)),
    coalesce(public._first((select name from public.staff where id = l.created_by)), 'UAN'), l.created_at
  from public.budget_lines l join public.events e on e.id = l.event_id where l.team_id is not null and (p_event is null or l.event_id = p_event);
  insert into public.dept_log(event_id, dept_id, team_id, kind, ref, link, title, detail, by_name, at)
  select bp.event_id, t.id, t.id, 'budget', bp.event_id::text, '#/e/' || e.slug || '/buget', 'Bugetul ediției aprobat', 'plafonul departamentului: ' || public._bud_eur(t.budget_baseline),
    public._first(bp.approved_name), bp.approved_at
  from public.budget_plans bp join public.events e on e.id = bp.event_id join public.teams t on t.event_id = bp.event_id and t.parent_id is null and t.budget_baseline is not null
  where p_event is null or bp.event_id = p_event;
  insert into public.dept_log(event_id, dept_id, team_id, kind, ref, link, title, detail, by_name, approved_name, at)
  select m.event_id, x.t, x.t, 'budget', m.id::text, '#/e/' || e.slug || '/buget', 'Bani mutați: ' || public._bud_eur(m.amount),
    coalesce(public._bud_side(m.from_name, m.from_team), 'buget nou') || ' → ' || coalesce(public._bud_side(m.to_name, m.to_team), 'scos din buget') || ' · ' || m.reason,
    public._first(m.requested_name), nullif(public._first(m.decided_name), public._first(m.requested_name)), coalesce(m.decided_at, m.created_at)
  from public.budget_moves m join public.events e on e.id = m.event_id cross join lateral (select distinct y as t from unnest(array[m.from_team, m.to_team]) y where y is not null) x
  where m.status = 'done' and (p_event is null or m.event_id = p_event);
  -- contracts and invoices
  insert into public.dept_log(event_id, dept_id, team_id, kind, ref, link, title, detail, by_name, at)
  select k.event_id, public._dept_of(l.team_id), l.team_id, 'contract', k.id::text, '#/e/' || e.slug || '/contracte?k=' || k.id, 'Contract cu ' || k.supplier,
    case k.status when 'signed' then 'semnat' || coalesce(' pe ' || public._dday(k.signed_on), '') when 'draft' then 'ciornă' when 'pending' then 'trimis spre aprobare' when 'approved' then 'aprobat' else 'anulat' end
      || ' · ' || public._bud_eur(k.value), public._first(k.created_name),
    coalesce(k.signed_on::timestamptz + interval '12 hours', k.created_at)
  from public.contracts k join public.budget_lines l on l.id = k.line_id join public.events e on e.id = k.event_id where p_event is null or k.event_id = p_event;
  insert into public.dept_log(event_id, dept_id, team_id, kind, ref, link, title, detail, by_name, at)
  select i.event_id, public._dept_of(l.team_id), l.team_id, 'invoice', i.id::text, '#/e/' || e.slug || '/facturi', 'Factura ' || i.number || ' · ' || o.supplier,
    x.what || ' · ' || public._bud_eur(i.amount) || ' · ' || public._po_label(o), public._first(x.who), x.at
  from public.invoices i join public.purchase_orders o on o.id = i.po_id join public.budget_lines l on l.id = o.line_id join public.events e on e.id = i.event_id
  cross join lateral (values ('primită' || case when i.source = 'document' then ' din document' else '' end, i.received_name, i.created_at),
                             ('livrare confirmată', i.confirmed_name, i.confirmed_at), ('plătită' || coalesce(' pe ' || public._dday(i.paid_on), ''), i.paid_name, i.paid_on::timestamptz + interval '10 hours')) as x(what, who, at)
  where x.at is not null and (p_event is null or i.event_id = p_event);
  -- decisions
  insert into public.dept_log(event_id, dept_id, team_id, kind, ref, link, title, detail, by_name, at)
  select d.event_id, public._dept_of(d.team_id), d.team_id, 'decision', d.id::text, case when d.page_id is not null then '#/docs/' || d.page_id || '?b=' || d.block_id end,
    'Decizie: ' || left(regexp_replace(d.body, '<[^>]+>', '', 'g'), 160), 'luată' || coalesce(' de ' || public._first(d.decided_name), '') || case when d.source = 'telegram' then ' · Telegram' else ' · pe o pagină' end,
    public._first(d.decided_name), d.decided_at
  from public.doc_decisions d where d.team_id is not null and d.event_id is not null and (p_event is null or d.event_id = p_event);
  select count(*) into n from public.dept_log where p_event is null or event_id = p_event;
  return jsonb_build_object('ok', true, 'lines', n);
end $$;

-- ---------------------------------------------------------------- rights
revoke execute on function public._staff(text) from public, anon, authenticated;
revoke execute on function public._actor_name() from public, anon, authenticated;
revoke execute on function public._dept_member(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._doc_in_scope(public.staff, public.doc_pages) from public, anon, authenticated;
revoke execute on function public._doc_edits(public.staff, public.doc_pages) from public, anon, authenticated;
revoke execute on function public._dept_log_guard() from public, anon, authenticated;
revoke execute on function public._dlog(uuid, uuid, text, text, text, text, text, text, text, timestamptz) from public, anon, authenticated;
revoke execute on function public._first(text) from public, anon, authenticated;
revoke execute on function public._dday(date) from public, anon, authenticated;
revoke execute on function public._log_doc_version() from public, anon, authenticated;
revoke execute on function public._log_step() from public, anon, authenticated;
revoke execute on function public._log_move() from public, anon, authenticated;
revoke execute on function public._log_line() from public, anon, authenticated;
revoke execute on function public._log_plan_approved() from public, anon, authenticated;
revoke execute on function public._log_envelope() from public, anon, authenticated;
revoke execute on function public._log_contract() from public, anon, authenticated;
revoke execute on function public._log_invoice() from public, anon, authenticated;
revoke execute on function public._log_decision() from public, anon, authenticated;
revoke execute on function public._team_approver(uuid, uuid) from public, anon, authenticated;
revoke execute on function public._doc_approver(public.doc_pages, uuid) from public, anon, authenticated;
revoke execute on function public._doc_suggest_decide(public.staff, public.staff_requests, boolean) from public, anon, authenticated;
revoke execute on function public._plan_proposal_decide(public.staff, public.staff_requests, boolean) from public, anon, authenticated;
revoke execute on function public._request_custom(public.staff, public.staff_requests, boolean) from public, anon, authenticated;
revoke execute on function public._request_json(public.staff_requests) from public, anon, authenticated;
revoke execute on function public._dept_log_backfill(uuid) from public, anon, authenticated;
grant execute on function public.console_task(text, text, text, boolean, uuid) to anon, authenticated;
grant execute on function public.console_step_state(text, text, text, text) to anon, authenticated;
grant execute on function public.docs_suggest(text, uuid, int, text, jsonb, text) to anon, authenticated;
grant execute on function public.docs_suggest_withdraw(text, uuid) to anon, authenticated;
grant execute on function public.docs_proposals(text, uuid) to anon, authenticated;
grant execute on function public.docs_suggestion(text, uuid) to anon, authenticated;
grant execute on function public.step_propose(text, text, text, jsonb) to anon, authenticated;
grant execute on function public.task_propose(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.dept_history(text, uuid, text, int) to anon, authenticated;

-- ---------------------------------------------------------------- the demo (service role only; after the history is rebuilt): two proposals waiting
-- for a department's head, made through the screens' own functions: the bars' head proposes a line on the North gates'
-- instructions (Radu decides), and security's head asks production to close the perimeter two days earlier (Victor decides)
create or replace function public._uan_changes_seed()
returns jsonb language plpgsql security definer set search_path = public as $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027'); cat public.staff; ops public.staff; p public.doc_pages; tok text; r1 jsonb; r2 jsonb;
begin
  if bp is null then return jsonb_build_object('ok', false, 'error', 'no_event'); end if;
  if exists (select 1 from public.doc_suggestions g join public.doc_pages d on d.id = g.page_id where d.event_id = bp) then return jsonb_build_object('ok', true, 'seeded', false); end if;
  select * into cat from public.staff where name like 'Cătălina Dumitru%' and active order by created_at limit 1;
  select * into ops from public.staff where pin = '202604';
  select * into p from public.doc_pages where event_id = bp and title = 'Instrucțiuni Porțile Nord' and archived_at is null;
  if cat.id is not null and p.id is not null then
    tok := public._tg_session(cat.id);
    r1 := public.docs_suggest(tok, p.id, p.version, p.title,
      p.content || jsonb_build_array(jsonb_build_object('id', 'bar-n1', 't', 'p', 'x', 'Marfa pentru barurile din zona Nord intră pe la N1, între 08:00 și 10:00, în fiecare zi de festival. Lăsați să treacă camioanele cu ecusonul „Baruri”, fără să le opriți la coadă.')),
      'Ca să nu așteptăm cu gheața la coadă dimineața.');
    delete from public.staff_sessions where token = tok;
  end if;
  if ops.id is not null then
    tok := public._tg_session(ops.id);
    r2 := public.step_propose(tok, 'beach-please-2027', 'c-' || md5('uan-build-3')::uuid, jsonb_build_object('due_on', '2027-06-30',
      'note', 'Pază pe perimetru din 1 iulie: vrem gardul închis cu o zi înainte.'));
    delete from public.staff_sessions where token = tok;
  end if;
  return jsonb_build_object('ok', true, 'page', r1, 'plan', r2);
end $$;
revoke execute on function public._uan_changes_seed() from public, anon, authenticated;
