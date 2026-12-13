-- 029 · UAN budget and purchasing (13 Dec 2026, local only).
-- Each edition has budget lines by department (a line may belong to a team: its lead keeps it). Orders are raised against a
-- line: an order within what the line has left and under the organization's limit (settings.po_auto_limit, 2.000 € by default),
-- or raised by finance or the owner, is approved at once; any other goes to finance through the same requests as every
-- approval (Home's "Te așteaptă", Telegram's buttons, escalation after 48 hours). Invoices are matched to an order: finance
-- records them, the department's head (or who runs the edition) confirms the delivery, finance marks them paid; the payment
-- itself stays in the bank and the accounts. Ticket income comes from the edition's own sales or EPS's data. Money is visible to
-- the owner, finance and who runs the edition; a team's lead sees and spends only their team's lines.

create table if not exists public.budget_lines (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  department text not null,
  team_id uuid references public.teams(id) on delete set null,
  name text not null,
  amount numeric(12,2) not null default 0 check (amount >= 0),
  note text,
  sort int not null default 0,
  created_by uuid references public.staff(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists budget_lines_event_idx on public.budget_lines(event_id);
create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  line_id uuid not null references public.budget_lines(id) on delete restrict,
  number int not null,
  supplier text not null,
  description text not null,
  amount numeric(12,2) not null check (amount > 0),
  needed_by date,
  doc_page uuid references public.doc_pages(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  request_id uuid references public.staff_requests(id) on delete set null,
  requested_by uuid references public.staff(id) on delete set null,
  requested_name text,
  decided_by text,
  decided_at timestamptz,
  note text,
  created_at timestamptz not null default now(),
  unique (event_id, number)
);
create index if not exists purchase_orders_line_idx on public.purchase_orders(line_id);
create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  po_id uuid not null references public.purchase_orders(id) on delete cascade,
  number text not null,
  amount numeric(12,2) not null check (amount > 0),
  issued_on date not null,
  due_on date,
  status text not null default 'received' check (status in ('received', 'confirmed', 'paid', 'rejected')),
  received_by uuid references public.staff(id) on delete set null,
  received_name text,
  confirmed_name text,
  confirmed_at timestamptz,
  paid_name text,
  paid_on date,
  note text,
  created_at timestamptz not null default now(),
  unique (po_id, number)
);
alter table public.budget_lines enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.invoices enable row level security;

-- ---------------------------------------------------------------- helpers
create or replace function public._bud_eur(x numeric)
returns text language sql immutable as $$ select replace(to_char(round(coalesce(x, 0))::bigint, 'FM999,999,999,990'), ',', '.') || ' €' $$;
-- sees every line and the income: the owner, finance, who runs the edition
create or replace function public._bud_all(s public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and public._sees_event(s, p_event) and (s.role in ('owner', 'finance') or public._runs_event(s, p_event))
$$;
-- sees a line: the above, or the lead of its team
create or replace function public._bud_line_sees(s public.staff, l public.budget_lines)
returns boolean language sql stable security definer set search_path = public as $$
  select public._bud_all(s, l.event_id) or (l.team_id is not null and public._sees_event(s, l.event_id) and public._leads_team(s, l.team_id))
$$;
-- what a line has: its budget, what approved orders commit, what invoices bill and what is paid
create or replace function public._bud_line_json(l public.budget_lines)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', l.id, 'department', l.department, 'team', l.team_id, 'team_name', (select name from public.teams where id = l.team_id),
    'name', l.name, 'amount', l.amount, 'note', l.note,
    'committed', coalesce((select sum(amount) from public.purchase_orders where line_id = l.id and status = 'approved'), 0),
    'pending', coalesce((select sum(amount) from public.purchase_orders where line_id = l.id and status = 'pending'), 0),
    'invoiced', coalesce((select sum(i.amount) from public.invoices i join public.purchase_orders o on o.id = i.po_id where o.line_id = l.id and i.status <> 'rejected'), 0),
    'paid', coalesce((select sum(i.amount) from public.invoices i join public.purchase_orders o on o.id = i.po_id where o.line_id = l.id and i.status = 'paid'), 0))
$$;
create or replace function public._bud_left(p_line uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select l.amount - coalesce((select sum(amount) from public.purchase_orders where line_id = l.id and status = 'approved'), 0) from public.budget_lines l where l.id = p_line
$$;
-- who approves orders: the first active finance person, else the owner
create or replace function public._bud_approver(p_not uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce((select id from public.staff where role = 'finance' and active and id <> p_not order by created_at limit 1),
                  (select id from public.staff where role = 'owner' and active order by created_at limit 1))
$$;
create or replace function public._po_label(o public.purchase_orders)
returns text language sql immutable as $$ select 'PO-' || lpad(o.number::text, 4, '0') $$;

-- ---------------------------------------------------------------- budget lines
create or replace function public.budget_line_set(p_session text, p_slug text, p_line jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; l public.budget_lines; lid uuid; dep text := left(btrim(coalesce(p_line->>'department', '')), 60);
  nm text := left(btrim(coalesce(p_line->>'name', '')), 120); amt numeric; tm uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._bud_all(s, e.id) then
    perform public._audit_ev(s.name, s.role, 'Încercare modificare buget', e.name || ': ' || nm, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  begin amt := round(coalesce(nullif(p_line->>'amount', ''), '0')::numeric, 2); exception when others then return public._err('bad_input'); end;
  if length(dep) < 2 or length(nm) < 2 or amt < 0 or amt > 1e10 then return public._err('bad_input'); end if;
  if coalesce(p_line->>'team', '') <> '' then
    select id into tm from public.teams where id::text = p_line->>'team' and event_id = e.id;
    if tm is null then return public._err('bad_input'); end if;
  end if;
  if coalesce(p_line->>'id', '') <> '' then
    select * into l from public.budget_lines where id::text = p_line->>'id' and event_id = e.id for update;
    if l.id is null then return public._err('not_found'); end if;
    update public.budget_lines set department = dep, name = nm, amount = amt, team_id = tm, note = nullif(left(btrim(coalesce(p_line->>'note', '')), 300), ''), updated_at = now()
      where id = l.id returning id into lid;
    perform public._audit_ev(s.name, s.role, 'Linie de buget schimbată', e.name || ': ' || dep || ' · ' || nm || ' · ' || public._bud_eur(l.amount) || ' → ' || public._bud_eur(amt), 'allowed', e.id);
  else
    insert into public.budget_lines(event_id, department, team_id, name, amount, note, sort, created_by)
    values (e.id, dep, tm, nm, amt, nullif(left(btrim(coalesce(p_line->>'note', '')), 300), ''), (select coalesce(max(sort), 0) + 1 from public.budget_lines where event_id = e.id), s.id)
    returning id into lid;
    perform public._audit_ev(s.name, s.role, 'Linie de buget nouă', e.name || ': ' || dep || ' · ' || nm || ' · ' || public._bud_eur(amt), 'allowed', e.id);
  end if;
  return jsonb_build_object('ok', true, 'id', lid);
end $$;

create or replace function public.budget_line_remove(p_session text, p_line uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; l public.budget_lines; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into l from public.budget_lines where id = p_line;
  if l.id is null or not public._bud_all(s, l.event_id) then return public._err('permission_denied'); end if;
  if exists (select 1 from public.purchase_orders where line_id = l.id) then return public._err('has_orders'); end if;
  select * into e from public.events where id = l.event_id;
  delete from public.budget_lines where id = l.id;
  perform public._audit_ev(s.name, s.role, 'Linie de buget scoasă', e.name || ': ' || l.department || ' · ' || l.name, 'allowed', e.id);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- orders
create or replace function public.po_create(p_session text, p_slug text, p_po jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; l public.budget_lines; o public.purchase_orders; amt numeric; due date; lim numeric; left_ numeric;
  sup text := left(btrim(coalesce(p_po->>'supplier', '')), 120); dsc text := left(btrim(coalesce(p_po->>'description', '')), 300);
  apr uuid; rid uuid; pg uuid; n int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  select * into l from public.budget_lines where id::text = coalesce(p_po->>'line', '') and event_id = e.id;
  if l.id is null then return public._err('bad_input'); end if;
  if not public._bud_line_sees(s, l) then
    perform public._audit_ev(s.name, s.role, 'Încercare comandă', e.name || ': ' || l.name, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  begin amt := round((p_po->>'amount')::numeric, 2); due := nullif(p_po->>'needed_by', '')::date; exception when others then return public._err('bad_input'); end;
  if amt is null or amt <= 0 or amt > 1e9 or length(sup) < 2 or length(dsc) < 3 then return public._err('bad_input'); end if;
  if coalesce(p_po->>'doc', '') <> '' then
    select id into pg from public.doc_pages p where p.id::text = p_po->>'doc' and p.event_id = e.id and public._doc_sees(s, p);
  end if;
  select coalesce(max(number), 0) + 1 into n from public.purchase_orders where event_id = e.id;
  lim := coalesce((select value from public.settings where key = 'po_auto_limit')::numeric, 2000);
  left_ := public._bud_left(l.id);
  insert into public.purchase_orders(event_id, line_id, number, supplier, description, amount, needed_by, doc_page, status, requested_by, requested_name, note)
  values (e.id, l.id, n, sup, dsc, amt, due, pg, 'pending', s.id, s.name, nullif(left(btrim(coalesce(p_po->>'note', '')), 300), '')) returning * into o;
  -- approved at once: raised by finance or the owner, or small and within the line
  if s.role in ('owner', 'finance') or (amt <= left_ and amt <= lim) then
    update public.purchase_orders set status = 'approved', decided_by = s.name, decided_at = now() where id = o.id;
    perform public._audit_ev(s.name, s.role, 'Comandă aprobată', e.name || ': ' || public._po_label(o) || ' · ' || sup || ' · ' || public._bud_eur(amt) || ' · ' || l.name, 'allowed', e.id);
    return jsonb_build_object('ok', true, 'id', o.id, 'number', public._po_label(o), 'status', 'approved');
  end if;
  apr := public._bud_approver(s.id);
  insert into public.staff_requests(kind, event_id, requested_by, approver, action, title, note, deadline)
  values ('approval', e.id, s.id, apr, jsonb_build_object('type', 'po_approve', 'po', o.id, 'event', e.slug),
    'Comandă ' || public._po_label(o) || ': ' || sup || ' · ' || public._bud_eur(amt),
    case when amt > left_ then 'Peste linia „' || l.name || '” cu ' || public._bud_eur(amt - left_) else 'Peste limita de ' || public._bud_eur(lim) || ' a unei comenzi' end,
    now() + interval '48 hours') returning id into rid;
  update public.purchase_orders set request_id = rid where id = o.id;
  perform public._audit_ev(s.name, s.role, 'Comandă trimisă spre aprobare', e.name || ': ' || public._po_label(o) || ' · ' || sup || ' · ' || public._bud_eur(amt) || ' · ' || l.name, 'allowed', e.id);
  return jsonb_build_object('ok', true, 'id', o.id, 'number', public._po_label(o), 'status', 'pending',
    'approver', split_part((select name from public.staff where id = apr), ' ·', 1), 'over', greatest(0, amt - left_));
end $$;

-- the approver's decision (through console_request_decide, from the screen or Telegram)
create or replace function public._po_decide(s public.staff, r public.staff_requests, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.purchase_orders; e public.events;
begin
  select * into o from public.purchase_orders where id::text = r.action->>'po' for update;
  if o.id is null or o.status <> 'pending' then return public._err('request_closed'); end if;
  select * into e from public.events where id = o.event_id;
  if not (s.role in ('owner', 'finance') or public._runs_event(s, e.id)) then return public._err('permission_denied'); end if;
  update public.purchase_orders set status = case when p_approve then 'approved' else 'declined' end, decided_by = s.name, decided_at = now() where id = o.id;
  perform public._audit_ev(s.name, s.role, case when p_approve then 'Comandă aprobată' else 'Comandă refuzată' end,
    e.name || ': ' || public._po_label(o) || ' · ' || o.supplier || ' · ' || public._bud_eur(o.amount), 'allowed', e.id);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.po_cancel(p_session text, p_po uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; o public.purchase_orders; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into o from public.purchase_orders where id = p_po for update;
  if o.id is null or not public._bud_line_sees(s, (select l from public.budget_lines l where l.id = o.line_id)) then return public._err('not_found'); end if;
  if o.status not in ('pending', 'approved') then return public._err('bad_input'); end if;
  if exists (select 1 from public.invoices where po_id = o.id and status <> 'rejected') then return public._err('has_invoices'); end if;
  if not (o.requested_by = s.id or public._bud_all(s, o.event_id)) then return public._err('permission_denied'); end if;
  select * into e from public.events where id = o.event_id;
  update public.purchase_orders set status = 'cancelled', decided_by = s.name, decided_at = now() where id = o.id;
  update public.staff_requests set status = 'declined', decided_by = s.name, decided_at = now(), result = jsonb_build_object('note', 'comanda a fost anulată')
    where id = o.request_id and status = 'open';
  perform public._audit_ev(s.name, s.role, 'Comandă anulată', e.name || ': ' || public._po_label(o) || ' · ' || o.supplier, 'allowed', e.id);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- invoices
create or replace function public.invoice_add(p_session text, p_po uuid, p_inv jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; o public.purchase_orders; l public.budget_lines; e public.events; amt numeric; iss date; due date; iid uuid;
  num text := left(btrim(coalesce(p_inv->>'number', '')), 40); billed numeric; lead uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into o from public.purchase_orders where id = p_po;
  select * into l from public.budget_lines where id = o.line_id;
  if o.id is null or not public._bud_line_sees(s, l) then return public._err('not_found'); end if;
  if o.status <> 'approved' then return public._err('po_not_approved'); end if;
  begin amt := round((p_inv->>'amount')::numeric, 2); iss := coalesce(nullif(p_inv->>'issued_on', '')::date, current_date); due := coalesce(nullif(p_inv->>'due_on', '')::date, iss + 30);
  exception when others then return public._err('bad_input'); end;
  if amt is null or amt <= 0 or length(num) < 1 or due < iss then return public._err('bad_input'); end if;
  if exists (select 1 from public.invoices where po_id = o.id and number = num) then return public._err('duplicate'); end if;
  select * into e from public.events where id = o.event_id;
  billed := coalesce((select sum(amount) from public.invoices where po_id = o.id and status <> 'rejected'), 0);
  insert into public.invoices(event_id, po_id, number, amount, issued_on, due_on, received_by, received_name, note)
  values (o.event_id, o.id, num, amt, iss, due, s.id, s.name, nullif(left(btrim(coalesce(p_inv->>'note', '')), 300), '')) returning id into iid;
  perform public._audit_ev(s.name, s.role, 'Factură primită', e.name || ': ' || o.supplier || ' · ' || num || ' · ' || public._bud_eur(amt) || ' · ' || public._po_label(o), 'allowed', e.id);
  -- the department confirms the delivery: the lead of the line's team, else whoever raised the order
  select m.staff_id into lead from public.team_members m where m.team_id = l.team_id and m.lead order by m.staff_id limit 1;
  lead := coalesce(lead, o.requested_by);
  if lead is not null and lead <> s.id then
    perform public._notify(lead, 'assignment', 'Confirmă livrarea: ' || o.supplier, e.name || ': factura ' || num || ' · ' || public._bud_eur(amt) || ' · ' || public._po_label(o),
      '#/e/' || e.slug || '/facturi', e.id);
  end if;
  return jsonb_build_object('ok', true, 'id', iid, 'over', greatest(0, billed + amt - o.amount));
end $$;

-- the department confirms the delivery (not finance on its own, unless it also runs the edition)
create or replace function public.invoice_confirm(p_session text, p_invoice uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; i public.invoices; o public.purchase_orders; l public.budget_lines; e public.events; f record;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into i from public.invoices where id = p_invoice for update;
  select * into o from public.purchase_orders where id = i.po_id;
  select * into l from public.budget_lines where id = o.line_id;
  if i.id is null or not public._bud_line_sees(s, l) then return public._err('not_found'); end if;
  if i.status <> 'received' then return public._err('bad_input'); end if;
  if not (public._runs_event(s, i.event_id) or s.role = 'owner' or (l.team_id is not null and public._leads_team(s, l.team_id)) or o.requested_by = s.id) then
    return public._err('permission_denied');
  end if;
  select * into e from public.events where id = i.event_id;
  update public.invoices set status = 'confirmed', confirmed_name = s.name, confirmed_at = now() where id = i.id;
  perform public._audit_ev(s.name, s.role, 'Livrare confirmată', e.name || ': ' || o.supplier || ' · factura ' || i.number || ' · ' || public._bud_eur(i.amount), 'allowed', e.id);
  for f in select id from public.staff where role = 'finance' and active and id <> s.id loop
    perform public._notify(f.id, 'deadline', 'De plătit: ' || o.supplier || ' · ' || public._bud_eur(i.amount),
      e.name || ': factura ' || i.number || ', livrarea confirmată de ' || split_part(s.name, ' ·', 1) || ' · scadentă pe ' || to_char(i.due_on, 'DD.MM.YYYY'), '#/e/' || e.slug || '/facturi', e.id);
  end loop;
  return jsonb_build_object('ok', true);
end $$;

-- finance records the payment made from the bank (the money moves outside UAN)
create or replace function public.invoice_pay(p_session text, p_invoice uuid, p_paid_on date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; i public.invoices; o public.purchase_orders; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into i from public.invoices where id = p_invoice for update;
  if i.id is null then return public._err('not_found'); end if;
  if s.role not in ('owner', 'finance') then
    perform public._audit_ev(s.name, s.role, 'Încercare plată factură', i.number, 'denied', i.event_id);
    return public._err('permission_denied');
  end if;
  if i.status <> 'confirmed' then return public._err('not_confirmed'); end if;
  select * into o from public.purchase_orders where id = i.po_id;
  select * into e from public.events where id = i.event_id;
  update public.invoices set status = 'paid', paid_name = s.name, paid_on = coalesce(p_paid_on, current_date) where id = i.id;
  perform public._audit_ev(s.name, s.role, 'Factură plătită', e.name || ': ' || o.supplier || ' · ' || i.number || ' · ' || public._bud_eur(i.amount), 'allowed', e.id);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.invoice_reject(p_session text, p_invoice uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; i public.invoices; o public.purchase_orders; l public.budget_lines; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into i from public.invoices where id = p_invoice for update;
  select * into o from public.purchase_orders where id = i.po_id;
  select * into l from public.budget_lines where id = o.line_id;
  if i.id is null or not public._bud_line_sees(s, l) then return public._err('not_found'); end if;
  if i.status not in ('received', 'confirmed') then return public._err('bad_input'); end if;
  select * into e from public.events where id = i.event_id;
  update public.invoices set status = 'rejected', note = coalesce(nullif(left(btrim(coalesce(p_note, '')), 300), ''), note) where id = i.id;
  perform public._audit_ev(s.name, s.role, 'Factură respinsă', e.name || ': ' || o.supplier || ' · ' || i.number || coalesce(' · ' || nullif(btrim(p_note), ''), ''), 'allowed', e.id);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- the edition's budget, as the person may see it
create or replace function public.console_budget(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; all_ boolean; today date := (now() at time zone 'Europe/Bucharest')::date; st jsonb; d14 numeric; days int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  all_ := public._bud_all(s, e.id);
  if not all_ and not exists (select 1 from public.budget_lines l where l.event_id = e.id and l.team_id is not null and public._leads_team(s, l.team_id)) then
    return public._err('permission_denied');
  end if;
  if all_ then
    st := public._statement(e);
    d14 := coalesce((select sum(total) from public.orders where event_id = e.id and created_at > now() - interval '14 days'), 0) / 14.0;
    days := greatest(0, (e.starts_at at time zone 'Europe/Bucharest')::date - today);
  end if;
  return jsonb_build_object('ok', true,
    'can', jsonb_build_object('all', all_, 'manage', all_, 'pay', s.role in ('owner', 'finance'), 'me', s.id),
    'auto_limit', coalesce((select value from public.settings where key = 'po_auto_limit')::numeric, 2000),
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.sort, t.created_at), '[]'::jsonb) from public.teams t where t.event_id = e.id),
    'lines', (select coalesce(jsonb_agg(public._bud_line_json(l) order by l.sort, l.created_at), '[]'::jsonb) from public.budget_lines l where l.event_id = e.id and public._bud_line_sees(s, l)),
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
    -- pages a contract may live in: the edition's database rows and pages the person may open
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'db', q.title) order by q.title nulls first, p.title), '[]'::jsonb)
      from public.doc_pages p left join public.doc_pages q on q.id = p.parent_id and q.kind = 'database'
      where p.event_id = e.id and p.archived_at is null and p.kind = 'page' and not p.is_template and public._doc_sees(s, p)),
    'income', case when all_ then jsonb_build_object('gross', st->'gross', 'refunds', st->'refunds', 'net', st->'organizer_net', 'fee_org', st->'fee_org',
        'tickets', st->'tickets', 'capacity', public._event_capacity(e.id), 'ticketing', e.ticketing, 'per_day', round(d14), 'days_left', days,
        'forecast', round((st->>'organizer_net')::numeric + d14 * days)) end);
end $$;

-- which of the newer modules the person reaches on an edition (the tabs follow it)
create or replace function public.console_modules(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  return jsonb_build_object('ok', true,
    'budget', public._bud_all(s, e.id) or exists (select 1 from public.budget_lines l where l.event_id = e.id and l.team_id is not null and public._leads_team(s, l.team_id)));
end $$;

-- ---------------------------------------------------------------- requests (redefined from 011): an order's approval, and how it reads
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
      when r.kind = 'approval' and r.action is not null then public._action_describe(r.action) end)
$$;

create or replace function public.console_request_decide(p_session text, p_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; r public.staff_requests; res jsonb; ev text; nt text := nullif(left(trim(coalesce(p_note, '')), 300), '');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into r from public.staff_requests where id = p_id for update;
  if not found then return public._err('request_not_found'); end if;
  if r.status <> 'open' then return public._err('request_closed'); end if;
  if not (r.approver = s.id or (s.role = 'owner' and r.kind = 'approval')) then
    perform public._audit(s.name, s.role, 'Încercare de a decide o cerere', r.title, 'denied');
    return public._err('permission_denied');
  end if;
  select name into ev from public.events where id = r.event_id;
  if r.kind = 'alert' then
    update public.staff_requests set status = 'done', decided_by = s.name, decided_at = now(), result = jsonb_build_object('note', nt) where id = r.id;
    perform public._audit(s.name, s.role, 'Alertă de la poartă preluată', coalesce(ev || ': ', '') || r.title, 'allowed');
    return jsonb_build_object('ok', true, 'status', 'done');
  end if;
  -- an order: approved or declined as an order
  if r.action->>'type' = 'po_approve' then
    res := public._po_decide(s, r, coalesce(p_approve, false));
    if not coalesce((res->>'ok')::boolean, false) then
      update public.staff_requests set status = 'failed', decided_by = s.name, decided_at = now(), result = res where id = r.id;
      return res || jsonb_build_object('status', 'failed');
    end if;
    update public.staff_requests set status = case when p_approve then 'approved' else 'declined' end, decided_by = s.name, decided_at = now(),
      result = jsonb_build_object('note', nt) where id = r.id;
    return jsonb_build_object('ok', true, 'status', case when p_approve then 'approved' else 'declined' end);
  end if;
  if not coalesce(p_approve, false) then
    update public.staff_requests set status = 'declined', decided_by = s.name, decided_at = now(), result = jsonb_build_object('note', nt) where id = r.id;
    perform public._audit(s.name, s.role, 'Cerere refuzată', coalesce(ev || ': ', '') || r.title, 'allowed');
    return jsonb_build_object('ok', true, 'status', 'declined');
  end if;
  res := public._apply_action(p_session, r.action);
  if coalesce((res->>'ok')::boolean, false) then
    -- a new member's PIN goes to the approver only, never into the request the requester can read
    update public.staff_requests set status = 'approved', decided_by = s.name, decided_at = now(),
      result = (res - 'pin') || jsonb_build_object('note', nt) where id = r.id;
    perform public._audit(s.name, s.role, 'Cerere aprobată și aplicată', coalesce(ev || ': ', '') || r.title, 'allowed');
    return res || jsonb_build_object('status', 'approved');
  end if;
  update public.staff_requests set status = 'failed', decided_by = s.name, decided_at = now(), result = res where id = r.id;
  return res || jsonb_build_object('status', 'failed');
end $$;

-- ---------------------------------------------------------------- rights
revoke execute on function public._bud_eur(numeric) from public, anon, authenticated;
revoke execute on function public._bud_all(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._bud_line_sees(public.staff, public.budget_lines) from public, anon, authenticated;
revoke execute on function public._bud_line_json(public.budget_lines) from public, anon, authenticated;
revoke execute on function public._bud_left(uuid) from public, anon, authenticated;
revoke execute on function public._bud_approver(uuid) from public, anon, authenticated;
revoke execute on function public._po_label(public.purchase_orders) from public, anon, authenticated;
revoke execute on function public._po_decide(public.staff, public.staff_requests, boolean) from public, anon, authenticated;
revoke execute on function public._request_json(public.staff_requests) from public, anon, authenticated;
grant execute on function public.budget_line_set(text, text, jsonb) to anon, authenticated;
grant execute on function public.budget_line_remove(text, uuid) to anon, authenticated;
grant execute on function public.po_create(text, text, jsonb) to anon, authenticated;
grant execute on function public.po_cancel(text, uuid) to anon, authenticated;
grant execute on function public.invoice_add(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.invoice_confirm(text, uuid) to anon, authenticated;
grant execute on function public.invoice_pay(text, uuid, date) to anon, authenticated;
grant execute on function public.invoice_reject(text, uuid, text) to anon, authenticated;
grant execute on function public.console_budget(text, text) to anon, authenticated;
grant execute on function public.console_modules(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- the demo (service role only; after the docs and links seeds): Beach, Please! 2027's
-- budget by department, the orders behind the supplier contracts, their first invoices, and one order over its line waiting for finance
create or replace function public._uan_budget_seed()
returns jsonb language plpgsql security definer set search_path = public as $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027');
  man public.staff; fin public.staff; ops public.staff; vic public.staff; prod uuid; sec uuid; r record; lid uuid; oid uuid; k int := 0; rid uuid; cdb uuid;
begin
  if bp is null then return jsonb_build_object('ok', false, 'error', 'no_event'); end if;
  if exists (select 1 from public.budget_lines where event_id = bp) then return jsonb_build_object('ok', true, 'seeded', false); end if;
  select * into man from public.staff where pin = '202601'; select * into fin from public.staff where pin = '202602'; select * into ops from public.staff where pin = '202604';
  select * into vic from public.staff where name like 'Victor Enache%' order by created_at limit 1;
  select id into prod from public.teams where event_id = bp and name = 'Producție';
  select id into sec from public.teams where event_id = bp and name = 'Securitate și acces';
  select id into cdb from public.doc_pages where event_id = bp and title = 'Contracte furnizori' and kind = 'database';
  for r in select * from (values
      ('Artiști', null::uuid, 'Onorarii artiști', 7400000), ('Artiști', null, 'Transport și cazare artiști', 900000),
      ('Producție', prod, 'Scene și structuri', 1250000), ('Producție', prod, 'Sunet, lumini și LED', 980000), ('Producție', prod, 'Energie și generatoare', 420000),
      ('Producție', prod, 'Garduri, porți și toalete', 380000), ('Producție', prod, 'Logistică de site', 270000),
      ('Securitate și acces', sec, 'Pază și control acces', 560000), ('Securitate și acces', sec, 'Medical și ambulanță', 150000), ('Securitate și acces', sec, 'Comunicații radio', 40000),
      ('Personal', null, 'Baruri și curățenie', 1100000), ('Personal', null, 'Voluntari: mese, tricouri, transport', 260000), ('Personal', null, 'Cazare staff', 180000),
      ('Marketing', null, 'Campanii online', 650000), ('Marketing', null, 'Afișaj și presă', 380000), ('Marketing', null, 'Producție video', 170000)) as x(dep, team, nm, amt) loop
    k := k + 1;
    insert into public.budget_lines(event_id, department, team_id, name, amount, sort, created_by, created_at) values (bp, r.dep, r.team, r.nm, r.amt, k, fin.id, now() - interval '60 days');
  end loop;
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
  insert into public.invoices(event_id, po_id, number, amount, issued_on, due_on, status, received_by, received_name, confirmed_name, confirmed_at, paid_name, paid_on, created_at)
  select bp, o.id, x.num, x.amt, current_date - x.ago, current_date - x.ago + 30, x.st, fin.id, fin.name,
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
  return jsonb_build_object('ok', true, 'lines', (select count(*) from public.budget_lines where event_id = bp), 'orders', k + 1);
end $$;
revoke execute on function public._uan_budget_seed() from public, anon, authenticated;
