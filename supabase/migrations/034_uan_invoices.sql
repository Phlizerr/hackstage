-- UAN invoices and contracts, captured once (13 Dec 2026, step 6 of the plan, after the festival team's feedback: "take a photo
-- of an invoice once, the AI places it in the right place and processes it"). Sebastian's rule for it: the photo is the tap.
-- A document arrives as a capture: a photo or PDF uploaded in UAN, or sent to the Telegram bot (privately, or in a team's group,
-- where the bot fetches the file: telegram_fetch). A reader outside the database (supabase/functions/reader/reader.js, run by
-- the dev server or an Edge Function) reads what is printed on it with Claude and hands the result back (capture_read_done).
-- The database then decides everything: it checks the reading (a duplicate, net + VAT = total, a valid Romanian tax ID, the
-- currency), finds the order it belongs to (the printed PO number, the supplier's tax ID or name, what the order has left, a
-- contract's payment due), and files the invoice there, waiting for the line's lead to confirm the delivery (029) and finance
-- to pay it. Anything uncertain waits in "De verificat" for the sender, the department's leads or finance, with the reading
-- prefilled. A contract read from a document is only ever a proposal a person checks and saves. Contracts are records with
-- their file and a payment schedule; submitting one raises its order through the same approval as any order (029), and each
-- payment due waits for its invoice. Approving, paying and signing stay with people.

-- ---------------------------------------------------------------- what invoices and orders learn
alter table public.purchase_orders add column if not exists supplier_tax_id text;
alter table public.invoices add column if not exists supplier_tax_id text;
alter table public.invoices add column if not exists vat numeric(12,2);
alter table public.invoices add column if not exists total numeric(12,2);
alter table public.invoices add column if not exists currency text not null default 'EUR';
alter table public.invoices add column if not exists orig_amount numeric(14,2);
alter table public.invoices add column if not exists rate numeric(12,6);
alter table public.invoices add column if not exists source text not null default 'manual';

-- ---------------------------------------------------------------- captured documents
create table if not exists public.captures (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  team_id uuid references public.teams(id) on delete set null,      -- where it came from: a team's group, or the sender's department
  kind text not null default 'auto' check (kind in ('auto', 'invoice', 'contract')),
  status text not null default 'reading' check (status in ('reading', 'to_place', 'waiting', 'filed', 'duplicate', 'discarded')),
  name text, mime text not null, size int not null, sha text not null, data bytea not null,
  source text not null default 'upload' check (source in ('upload', 'telegram')),
  tg_chat bigint, tg_message bigint,
  sent_by uuid references public.staff(id) on delete set null, sent_name text,
  found text,                 -- what the reading says it is: invoice, contract, other
  read jsonb,                 -- what was printed on it, as read (never changed afterwards)
  read_at timestamptz, read_model text, read_error text, read_tries int not null default 0, taken_at timestamptz,
  checks jsonb,               -- the database's checks of the reading
  guess jsonb,                -- the order (or line) it most likely belongs to
  fields jsonb,               -- what was filed, after a person's corrections
  note text,                  -- why it waits
  po_id uuid references public.purchase_orders(id) on delete set null,   -- an order raised for it, waiting for approval
  invoice_id uuid references public.invoices(id) on delete set null,
  placed_by text, placed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists captures_event_idx on public.captures(event_id, created_at desc);
create index if not exists captures_reading_idx on public.captures(created_at) where status = 'reading';
alter table public.invoices add column if not exists capture_id uuid references public.captures(id) on delete set null;

create table if not exists public.contracts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  line_id uuid references public.budget_lines(id) on delete set null,
  po_id uuid references public.purchase_orders(id) on delete set null,
  supplier text not null, supplier_tax_id text,
  title text not null,
  value numeric(12,2) not null check (value > 0),
  starts_on date, ends_on date, signed_on date, notice_on date,
  status text not null default 'draft' check (status in ('draft', 'pending', 'approved', 'signed', 'cancelled')),
  capture_id uuid references public.captures(id) on delete set null,
  doc_page uuid references public.doc_pages(id) on delete set null,
  note text,
  created_by uuid references public.staff(id) on delete set null, created_name text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists contracts_event_idx on public.contracts(event_id);
create table if not exists public.contract_payments (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete cascade,
  seq int not null,
  label text not null,
  amount numeric(12,2) not null check (amount > 0),
  due_on date,
  invoice_id uuid references public.invoices(id) on delete set null
);
alter table public.captures add column if not exists contract_id uuid references public.contracts(id) on delete set null;
alter table public.invoices add column if not exists payment_id uuid references public.contract_payments(id) on delete set null;

-- files the bot fetches from Telegram (the database can't): a photo or PDF someone sent
create table if not exists public.telegram_fetch (
  id bigserial primary key,
  chat_id bigint not null, message_id bigint, file_id text not null, mime text, name text, size int,
  staff_id uuid references public.staff(id) on delete set null,
  event_id uuid references public.events(id) on delete cascade,
  team_id uuid references public.teams(id) on delete set null,
  attempts int not null default 0, taken_at timestamptz, done_at timestamptz, error text,
  capture_id uuid references public.captures(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.captures enable row level security;
alter table public.contracts enable row level security;
alter table public.contract_payments enable row level security;
alter table public.telegram_fetch enable row level security;

-- ---------------------------------------------------------------- helpers
-- a Romanian tax ID (CUI/CIF, with or without RO): its control digit (key 753217532)
create or replace function public._ro_cui_ok(t text)
returns boolean language plpgsql immutable as $$
declare d text := regexp_replace(upper(coalesce(t, '')), '^RO|\s', '', 'g'); body text; k text := '753217532'; s int := 0; c int;
begin
  if d !~ '^\d{2,10}$' then return false; end if;
  body := lpad(left(d, length(d) - 1), 9, '0');
  for i in 1..9 loop s := s + substr(body, i, 1)::int * substr(k, i, 1)::int; end loop;
  c := (s * 10) % 11; if c = 10 then c := 0; end if;
  return c = right(d, 1)::int;
end $$;
create or replace function public._cui_digits(t text)
returns text language sql immutable as $$ select nullif(regexp_replace(coalesce(t, ''), '\D', '', 'g'), '') $$;
-- a supplier's name, for matching: no diacritics, punctuation or legal form
create or replace function public._sup_norm(t text)
returns text language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(translate(lower(coalesce(t, '')), 'ăâîșşțţéè', 'aaissttee'), '[^a-z0-9]+', ' ', 'g'),
    '(^| )(s ?r ?l( ?d)?|s ?a|s ?c|pfa|ii|if|ltd|gmbh)( |$)', ' ', 'g'), ' +', ' ', 'g'))
$$;
create or replace function public._inv_no(t text)
returns text language sql immutable as $$ select upper(regexp_replace(coalesce(t, ''), '[^0-9A-Za-z]+', '', 'g')) $$;
-- what an order has billed and has left
create or replace function public._po_billed(p_po uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0) from public.invoices where po_id = p_po and status <> 'rejected'
$$;
create or replace function public._reader_on()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.settings where key = 'reader'), '') = 'on'
$$;
-- who sees and handles a captured document: who sent it, the leads of its department, finance, who runs the edition
create or replace function public._capture_acts(s public.staff, c public.captures)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and public._sees_event(s, c.event_id) and (c.sent_by = s.id or public._bud_all(s, c.event_id)
    or (c.team_id is not null and public._dept_leads_any(s, public._dept_of(c.team_id))))
$$;
-- the person's department on an edition: the team they lead, else the first they belong to
create or replace function public._my_dept(s public.staff, p_event uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select public._dept_of(m.team_id) from public.team_members m join public.teams t on t.id = m.team_id
  where m.staff_id = s.id and t.event_id = p_event order by m.lead desc, t.sort, t.created_at limit 1
$$;
create or replace function public.reader_set(p_on boolean)
returns jsonb language sql security definer set search_path = public as $$
  insert into public.settings(key, value) values ('reader', case when p_on then 'on' else '' end) on conflict (key) do update set value = excluded.value
  returning jsonb_build_object('ok', true)
$$;

-- ---------------------------------------------------------------- a new capture (from the screen or Telegram)
create or replace function public._capture_new(p_event uuid, p_team uuid, p_kind text, p_name text, p_mime text, p_bin bytea,
  p_source text, p_by public.staff, p_chat bigint default null, p_msg bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.captures; sh text := encode(sha256(p_bin), 'hex');
begin
  -- the same file again: the same capture
  select * into c from public.captures where event_id = p_event and sha = sh and status <> 'discarded' order by created_at limit 1;
  if c.id is not null then return jsonb_build_object('ok', true, 'id', c.id, 'status', c.status, 'same_file', true); end if;
  insert into public.captures(event_id, team_id, kind, status, name, mime, size, sha, data, source, tg_chat, tg_message, sent_by, sent_name, note)
  values (p_event, p_team, coalesce(p_kind, 'auto'), case when public._reader_on() then 'reading' else 'to_place' end,
    left(nullif(btrim(coalesce(p_name, '')), ''), 120), p_mime, length(p_bin), sh, p_bin, p_source, p_chat, p_msg, p_by.id, p_by.name,
    case when public._reader_on() then null else 'Citirea automată nu e pornită: completează datele.' end)
  returning * into c;
  perform public._audit_ev(p_by.name, p_by.role, 'Document primit', (select name from public.events where id = p_event) || ': ' || coalesce(c.name, c.mime)
    || case when p_source = 'telegram' then ' · Telegram' else '' end, 'allowed', p_event);
  return jsonb_build_object('ok', true, 'id', c.id, 'status', c.status);
end $$;

create or replace function public.capture_add(p_session text, p_slug text, p_doc jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; bin bytea; mime text := lower(coalesce(p_doc->>'mime', '')); tm uuid; k text := coalesce(nullif(p_doc->>'kind', ''), 'auto');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._bud_reads(s, e.id) then return public._err('permission_denied'); end if;
  if mime not in ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf') then return public._err('file_type'); end if;
  if k not in ('auto', 'invoice', 'contract') then return public._err('bad_input'); end if;
  begin bin := decode(coalesce(p_doc->>'data', ''), 'base64'); exception when others then return public._err('bad_input'); end;
  if length(bin) < 100 then return public._err('bad_input'); end if;
  if length(bin) > 10485760 then return public._err('file_too_big'); end if;
  if coalesce(p_doc->>'team', '') <> '' then select id into tm from public.teams where id::text = p_doc->>'team' and event_id = e.id; end if;
  tm := coalesce(tm, public._my_dept(s, e.id));
  return public._capture_new(e.id, tm, k, p_doc->>'name', mime, bin, 'upload', s);
end $$;

-- ---------------------------------------------------------------- the reader's side (service role)
create or replace function public.capture_take(p_limit int default 3)
returns jsonb language sql security definer set search_path = public as $$
  with x as (select id from public.captures where status = 'reading' and read_tries < 3 and (taken_at is null or taken_at < now() - interval '3 minutes')
             order by created_at limit greatest(1, least(coalesce(p_limit, 3), 10)) for update skip locked),
  u as (update public.captures c set taken_at = now() from x where c.id = x.id returning c.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'name', name, 'mime', mime, 'data', replace(encode(data, 'base64'), E'\n', ''))), '[]'::jsonb) from u
$$;

-- an invoice on an order: what invoice_add (029) does, for a document (it keeps the file, the VAT, the currency, a contract's payment)
create or replace function public._invoice_insert(p_po uuid, f jsonb, p_capture uuid, p_by_id uuid, p_by_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.purchase_orders; l public.budget_lines; e public.events; iid uuid; amt numeric := round((f->>'amount')::numeric, 2);
  iss date := coalesce(nullif(f->>'issued_on', '')::date, current_date); due date := nullif(f->>'due_on', '')::date; num text := left(btrim(coalesce(f->>'number', '')), 40);
  pay uuid; lead uuid; billed numeric;
begin
  select * into o from public.purchase_orders where id = p_po;
  select * into l from public.budget_lines where id = o.line_id;
  select * into e from public.events where id = o.event_id;
  if o.id is null or o.status <> 'approved' then return public._err('po_not_approved'); end if;
  if amt is null or amt <= 0 or length(num) < 1 then return public._err('bad_input'); end if;
  if exists (select 1 from public.invoices where po_id = o.id and public._inv_no(number) = public._inv_no(num)) then return public._err('duplicate'); end if;
  billed := public._po_billed(o.id);
  -- a contract's payment due: the first one still open with this amount (1% either way)
  select p.id, coalesce(due, p.due_on) into pay, due from public.contract_payments p join public.contracts k on k.id = p.contract_id
  where k.po_id = o.id and p.invoice_id is null and abs(p.amount - amt) <= greatest(1, p.amount * 0.01) order by p.seq limit 1;
  due := coalesce(due, iss + 30);
  if due < iss then due := iss + 30; end if;
  insert into public.invoices(event_id, po_id, number, amount, issued_on, due_on, received_by, received_name, note, supplier_tax_id, vat, total, currency, orig_amount, rate, source, capture_id, payment_id)
  values (o.event_id, o.id, num, amt, iss, due, p_by_id, p_by_name, nullif(left(btrim(coalesce(f->>'note', '')), 300), ''), nullif(left(coalesce(f->>'tax_id', ''), 20), ''),
    nullif(f->>'vat', '')::numeric, nullif(f->>'total', '')::numeric, coalesce(nullif(f->>'currency', ''), 'EUR'), nullif(f->>'orig_amount', '')::numeric, nullif(f->>'rate', '')::numeric,
    case when p_capture is not null then 'document' else 'manual' end, p_capture, pay)
  returning id into iid;
  if pay is not null then update public.contract_payments set invoice_id = iid where id = pay; end if;
  if o.supplier_tax_id is null and coalesce(f->>'tax_id', '') <> '' then update public.purchase_orders set supplier_tax_id = left(f->>'tax_id', 20) where id = o.id; end if;
  perform public._audit_ev(coalesce(p_by_name, 'UAN'), coalesce((select role from public.staff where id = p_by_id), 'system'), 'Factură primită',
    e.name || ': ' || o.supplier || ' · ' || num || ' · ' || public._bud_eur(amt) || ' · ' || public._po_label(o) || case when p_capture is not null then ' · din document' else '' end, 'allowed', e.id);
  -- the department confirms the delivery: the lead of the line's team, else whoever raised the order
  select m.staff_id into lead from public.team_members m where m.team_id = l.team_id and m.lead order by m.staff_id limit 1;
  lead := coalesce(lead, o.requested_by);
  if lead is not null and lead is distinct from p_by_id then
    perform public._notify(lead, 'assignment', 'Confirmă livrarea: ' || o.supplier, e.name || ': factura ' || num || ' · ' || public._bud_eur(amt) || ' · ' || public._po_label(o),
      '#/e/' || e.slug || '/facturi', e.id);
  end if;
  return jsonb_build_object('ok', true, 'id', iid, 'over', greatest(0, billed + amt - o.amount), 'payment', pay, 'lead', lead);
end $$;

-- what the database makes of a reading: checks, the order, and either the invoice filed or a reason to ask
create or replace function public._capture_process(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.captures; e public.events; r jsonb; typ text; sup text; tax text; num text; cur text; net numeric; vat numeric; tot numeric; rate numeric;
  amt numeric; iss date; due date; unsure jsonb; ref text; chk jsonb := '{}'::jsonb; why text; dep uuid; po uuid; n int; best record; dup record;
  res jsonb; f jsonb; lead text; o public.purchase_orders; l public.budget_lines;
begin
  select * into c from public.captures where id = p_id for update;
  select * into e from public.events where id = c.event_id;
  r := coalesce(c.read, '{}'::jsonb);
  typ := coalesce(r->>'type', 'other');
  if c.kind <> 'auto' and typ = 'other' then typ := c.kind; end if;
  update public.captures set found = typ where id = c.id;
  if typ = 'contract' then
    update public.captures set status = 'to_place', note = 'Contract citit: verifică datele și salvează-l.' where id = c.id;
    return jsonb_build_object('ok', true, 'outcome', 'contract');
  end if;
  if typ <> 'invoice' then
    update public.captures set status = 'to_place', note = 'Nu pare o factură sau un contract.' where id = c.id;
    return jsonb_build_object('ok', true, 'outcome', 'other');
  end if;
  sup := nullif(btrim(r#>>'{supplier,name}'), ''); tax := nullif(btrim(r#>>'{supplier,tax_id}'), ''); num := nullif(btrim(r->>'number'), '');
  cur := upper(coalesce(nullif(btrim(r->>'currency'), ''), 'EUR')); if cur in ('LEI', 'RON.') then cur := 'RON'; end if; if cur = '€' then cur := 'EUR'; end if;
  begin net := nullif(r->>'net', '')::numeric; vat := nullif(r->>'vat', '')::numeric; tot := nullif(r->>'total', '')::numeric; rate := nullif(r->>'exchange_rate', '')::numeric;
  exception when others then net := null; end;
  begin iss := nullif(r->>'issued_on', '')::date; exception when others then iss := null; end;
  begin due := nullif(r->>'due_on', '')::date; exception when others then due := null; end;
  unsure := coalesce(r->'unsure', '[]'::jsonb);
  ref := substring(upper(coalesce(r->>'order_ref', '')) from 'PO-?\s*0*(\d{1,6})');
  if net is null and tot is not null then net := tot - coalesce(vat, 0); end if;
  -- the checks
  chk := jsonb_build_object(
    'sums', case when net is not null and vat is not null and tot is not null then abs(net + vat - tot) <= 0.05 end,
    'tax_id', case when tax is not null then public._ro_cui_ok(tax) or tax !~ '^(RO)?\s*\d' end,
    'currency', cur);
  -- the amount in euros: the net in EUR, or in RON at a rate printed on it
  amt := case when cur = 'EUR' then net when rate is not null and rate > 0 then round(net / rate, 2) end;
  -- already recorded: the same number from the same supplier
  select i.id, i.number, public._po_label(o2) as po into dup from public.invoices i join public.purchase_orders o2 on o2.id = i.po_id
  where i.event_id = c.event_id and num is not null and public._inv_no(i.number) = public._inv_no(num)
    and ((tax is not null and public._cui_digits(coalesce(i.supplier_tax_id, o2.supplier_tax_id)) = public._cui_digits(tax)) or (sup is not null and public._sup_norm(o2.supplier) = public._sup_norm(sup)))
  limit 1;
  if dup.id is not null then
    update public.captures set status = 'duplicate', invoice_id = dup.id, checks = chk || jsonb_build_object('duplicate', dup.po), note = 'Factura e deja înregistrată pe ' || dup.po || '.' where id = c.id;
    return jsonb_build_object('ok', true, 'outcome', 'duplicate', 'po', dup.po, 'number', dup.number, 'supplier', sup);
  end if;
  -- the order: the PO number printed on it, else the supplier's approved orders with room for it (its department first)
  dep := case when c.team_id is not null then public._dept_of(c.team_id) end;
  if ref is not null then
    select o2.id into po from public.purchase_orders o2 where o2.event_id = c.event_id and o2.number = ref::int and o2.status = 'approved'
      and (sup is null or tax is null or public._sup_norm(o2.supplier) = public._sup_norm(sup) or public._cui_digits(o2.supplier_tax_id) = public._cui_digits(tax) or o2.supplier_tax_id is null);
  end if;
  if po is null and (sup is not null or tax is not null) then
    select count(*) into n from public.purchase_orders o2 where o2.event_id = c.event_id and o2.status = 'approved'
      and ((tax is not null and public._cui_digits(o2.supplier_tax_id) = public._cui_digits(tax)) or (sup is not null and public._sup_norm(o2.supplier) = public._sup_norm(sup)));
    select o2.id, o2.amount - public._po_billed(o2.id) as room,
        exists (select 1 from public.contract_payments p join public.contracts k on k.id = p.contract_id where k.po_id = o2.id and p.invoice_id is null
          and amt is not null and abs(p.amount - amt) <= greatest(1, p.amount * 0.01)) as due_match,
        dep is not null and public._dept_of(l2.team_id) = dep as mine
      into best
    from public.purchase_orders o2 join public.budget_lines l2 on l2.id = o2.line_id
    where o2.event_id = c.event_id and o2.status = 'approved'
      and ((tax is not null and public._cui_digits(o2.supplier_tax_id) = public._cui_digits(tax)) or (sup is not null and public._sup_norm(o2.supplier) = public._sup_norm(sup)))
    order by 3 desc, (amt is not null and o2.amount - public._po_billed(o2.id) >= amt - 0.5) desc, 4 desc, o2.number desc limit 1;
    -- one order, or one that clearly fits (a payment due with this amount, or the only one with room)
    if best.id is not null and (n = 1 or best.due_match or (amt is not null and best.room >= amt - 0.5
        and (select count(*) from public.purchase_orders o3 where o3.event_id = c.event_id and o3.status = 'approved'
              and ((tax is not null and public._cui_digits(o3.supplier_tax_id) = public._cui_digits(tax)) or (sup is not null and public._sup_norm(o3.supplier) = public._sup_norm(sup)))
              and o3.amount - public._po_billed(o3.id) >= amt - 0.5) = 1)) then
      po := best.id;
    end if;
  end if;
  update public.captures set checks = chk, guess = case when po is not null then jsonb_build_object('po', po) end where id = c.id;
  -- why it can't be filed on its own
  why := case
    when sup is null or num is null or net is null then 'Lipsesc date de pe factură: completează-le.'
    when unsure ?| array['supplier', 'number', 'net', 'total', 'currency'] then 'Unele date nu se citesc sigur: verifică-le.'
    when chk->>'sums' = 'false' then 'Suma fără TVA, TVA-ul și totalul nu se potrivesc.'
    when chk->>'tax_id' = 'false' then 'Codul fiscal al furnizorului nu e valid.'
    when amt is null then 'Factura e în ' || cur || ' și nu are cursul tipărit: scrie suma în euro.'
    when po is null and (select count(*) from public.purchase_orders o2 where o2.event_id = c.event_id and o2.status = 'approved'
        and ((tax is not null and public._cui_digits(o2.supplier_tax_id) = public._cui_digits(tax)) or public._sup_norm(o2.supplier) = public._sup_norm(sup))) > 1 then 'Furnizorul are mai multe comenzi: alege-o pe cea bună.'
    when po is null then 'Nu am găsit o comandă a acestui furnizor: alege linia de buget.'
  end;
  f := jsonb_build_object('supplier', sup, 'tax_id', tax, 'number', num, 'issued_on', iss, 'due_on', due, 'net', net, 'vat', vat, 'total', tot, 'currency', cur,
    'amount', amt, 'orig_amount', case when cur <> 'EUR' then net end, 'rate', case when cur <> 'EUR' then rate end);
  if why is not null then
    update public.captures set status = 'to_place', note = why, fields = f where id = c.id;
    return jsonb_build_object('ok', true, 'outcome', 'to_place', 'why', why, 'supplier', sup, 'amount', amt);
  end if;
  res := public._invoice_insert(po, f, c.id, c.sent_by, c.sent_name);
  if not coalesce((res->>'ok')::boolean, false) then
    update public.captures set status = 'to_place', note = 'Nu am putut pune factura pe comandă: alege tu.', fields = f where id = c.id;
    return jsonb_build_object('ok', true, 'outcome', 'to_place', 'why', res->>'error');
  end if;
  update public.captures set status = 'filed', invoice_id = (res->>'id')::uuid, fields = f, placed_by = 'UAN', placed_at = now(), note = null where id = c.id;
  select * into o from public.purchase_orders where id = po; select * into l from public.budget_lines where id = o.line_id;
  select split_part(name, ' ·', 1) into lead from public.staff where id = (res->>'lead')::uuid;
  return jsonb_build_object('ok', true, 'outcome', 'filed', 'po', public._po_label(o), 'line', l.name, 'supplier', o.supplier, 'number', num, 'amount', amt,
    'over', (res->>'over')::numeric, 'lead', lead, 'payment', res->>'payment');
end $$;

-- tells the sender what happened: in their Telegram chat or group (a reply to their photo), or on the screen they sent it from
create or replace function public._capture_tell(c public.captures, x jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare msg text; e public.events;
begin
  if c.source <> 'telegram' or c.tg_chat is null then return; end if;
  select * into e from public.events where id = c.event_id;
  msg := case x->>'outcome'
    when 'filed' then '✓ Factura ' || coalesce(x->>'number', '') || ' de la ' || coalesce(x->>'supplier', '') || ', ' || public._bud_eur((x->>'amount')::numeric) || ' fără TVA, e pe '
      || (x->>'po') || ' · ' || (x->>'line') || '.' || case when coalesce((x->>'over')::numeric, 0) > 0 then ' Trece peste comandă cu ' || public._bud_eur((x->>'over')::numeric) || '.' else '' end
      || case when x->>'lead' is not null then ' ' || (x->>'lead') || ' confirmă livrarea.' else '' end
    when 'duplicate' then 'Factura ' || coalesce(x->>'number', '') || ' e deja înregistrată pe ' || (x->>'po') || '.'
    when 'to_place' then 'Am citit documentul, dar ' || lower(left(coalesce(x->>'why', ''), 1)) || substr(coalesce(x->>'why', ''), 2) || ' Îl găsești în UAN › Buget › Facturi, la „De verificat”.'
    when 'contract' then 'Am citit contractul. Verifică-l și salvează-l în UAN › Buget › Facturi, la „De verificat”.'
    when 'other' then 'Nu pare o factură sau un contract. L-am pus la „De verificat” în UAN › Buget › Facturi.'
    when 'failed' then 'Nu am putut citi documentul. Îl găsești la „De verificat” în UAN › Buget › Facturi; completează datele acolo.'
    else null end;
  if msg is not null then
    perform public._tg_send(c.tg_chat, msg, case when public._tg_url('#/e/' || e.slug || '/facturi') is not null and x->>'outcome' <> 'filed'
      then jsonb_build_array(jsonb_build_array(jsonb_build_object('text', 'Deschide în UAN', 'url', public._tg_url('#/e/' || e.slug || '/facturi?cap=' || c.id)))) end,
      'capture', c.id::text, c.tg_message);
  end if;
end $$;

-- the reader hands back what it read (service role): the database checks, matches and files it
create or replace function public.capture_read_done(p_id uuid, p_read jsonb, p_model text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.captures; x jsonb;
begin
  select * into c from public.captures where id = p_id for update;
  if c.id is null or c.status <> 'reading' then return public._err('not_found'); end if;
  if jsonb_typeof(p_read) <> 'object' then return public._err('bad_input'); end if;
  update public.captures set read = p_read, read_at = now(), read_model = left(coalesce(p_model, ''), 60), read_error = null where id = c.id;
  x := public._capture_process(c.id);
  select * into c from public.captures where id = p_id;
  perform public._capture_tell(c, x);
  return x;
end $$;

create or replace function public.capture_read_fail(p_id uuid, p_error text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.captures;
begin
  update public.captures set read_tries = read_tries + 1, read_error = left(coalesce(p_error, ''), 300), taken_at = null where id = p_id and status = 'reading' returning * into c;
  if c.id is null then return public._err('not_found'); end if;
  if c.read_tries >= 2 then
    update public.captures set status = 'to_place', note = 'Nu am putut citi documentul: completează datele.' where id = c.id returning * into c;
    perform public._capture_tell(c, jsonb_build_object('outcome', 'failed'));
  end if;
  return jsonb_build_object('ok', true, 'status', c.status);
end $$;

-- ---------------------------------------------------------------- a person places what waits
create or replace function public.capture_place(p_session text, p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; c public.captures; e public.events; o public.purchase_orders; l public.budget_lines; f jsonb; amt numeric; res jsonb; slug text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into c from public.captures where id = p_id for update;
  if c.id is null or not public._capture_acts(s, c) then return public._err('not_found'); end if;
  if c.status not in ('to_place', 'reading') then return public._err('request_closed'); end if;
  select * into e from public.events where id = c.event_id;
  begin amt := round((p->>'amount')::numeric, 2); exception when others then return public._err('bad_input'); end;
  if amt is null or amt <= 0 or length(btrim(coalesce(p->>'number', ''))) < 1 or length(btrim(coalesce(p->>'supplier', ''))) < 2 then return public._err('bad_input'); end if;
  begin perform nullif(p->>'issued_on', '')::date, nullif(p->>'due_on', '')::date; exception when others then return public._err('bad_input'); end;
  f := jsonb_build_object('supplier', btrim(p->>'supplier'), 'tax_id', nullif(btrim(coalesce(p->>'tax_id', '')), ''), 'number', btrim(p->>'number'),
    'issued_on', nullif(p->>'issued_on', ''), 'due_on', nullif(p->>'due_on', ''), 'amount', amt, 'vat', nullif(p->>'vat', ''), 'total', nullif(p->>'total', ''),
    'currency', coalesce(nullif(p->>'currency', ''), 'EUR'), 'orig_amount', nullif(p->>'orig_amount', ''), 'rate', nullif(p->>'rate', ''));
  if exists (select 1 from public.invoices i join public.purchase_orders o2 on o2.id = i.po_id where i.event_id = c.event_id
      and public._inv_no(i.number) = public._inv_no(f->>'number') and public._sup_norm(o2.supplier) = public._sup_norm(f->>'supplier')) then
    return public._err('duplicate');
  end if;
  if coalesce(p->>'po', '') <> '' then
    -- on an order that exists
    select * into o from public.purchase_orders where id::text = p->>'po' and event_id = c.event_id;
    select * into l from public.budget_lines where id = o.line_id;
    if o.id is null or not public._bud_line_sees(s, l) then return public._err('not_found'); end if;
    res := public._invoice_insert(o.id, f, c.id, s.id, s.name);
    if not coalesce((res->>'ok')::boolean, false) then return res; end if;
    update public.captures set status = 'filed', invoice_id = (res->>'id')::uuid, fields = f, placed_by = s.name, placed_at = now(), note = null where id = c.id;
    return jsonb_build_object('ok', true, 'status', 'filed', 'over', res->'over', 'po', public._po_label(o));
  end if;
  -- on a new order on a line: approved now, or waiting for finance (then the invoice files itself when it is approved)
  res := public.po_create(p_session, e.slug, jsonb_build_object('line', p->>'line', 'supplier', f->>'supplier', 'description',
    coalesce(nullif(btrim(coalesce(p->>'description', '')), ''), 'Factura ' || (f->>'number')), 'amount', amt));
  if not coalesce((res->>'ok')::boolean, false) then return res; end if;
  update public.purchase_orders set supplier_tax_id = f->>'tax_id' where id = (res->>'id')::uuid;
  if res->>'status' = 'approved' then
    res := public._invoice_insert((res->>'id')::uuid, f, c.id, s.id, s.name) || jsonb_build_object('po', res->>'number');
    if not coalesce((res->>'ok')::boolean, false) then return res; end if;
    update public.captures set status = 'filed', invoice_id = (res->>'id')::uuid, fields = f, placed_by = s.name, placed_at = now(), note = null where id = c.id;
    return jsonb_build_object('ok', true, 'status', 'filed', 'po', res->>'po');
  end if;
  update public.captures set status = 'waiting', po_id = (res->>'id')::uuid, fields = f, placed_by = s.name, placed_at = now(),
    note = 'Așteaptă aprobarea comenzii ' || (res->>'number') || '.' where id = c.id;
  return jsonb_build_object('ok', true, 'status', 'waiting', 'po', res->>'number', 'approver', res->>'approver');
end $$;

create or replace function public.capture_discard(p_session text, p_id uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; c public.captures;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into c from public.captures where id = p_id for update;
  if c.id is null or not public._capture_acts(s, c) then return public._err('not_found'); end if;
  if c.status not in ('to_place', 'reading', 'duplicate') then return public._err('request_closed'); end if;
  update public.captures set status = 'discarded', placed_by = s.name, placed_at = now(), note = nullif(left(btrim(coalesce(p_note, '')), 300), '') where id = c.id;
  perform public._audit_ev(s.name, s.role, 'Document pus deoparte', coalesce(c.name, c.mime) || coalesce(' · ' || nullif(btrim(p_note), ''), ''), 'allowed', c.event_id);
  return jsonb_build_object('ok', true);
end $$;

-- the file itself, for its preview (who may see the capture, or the invoice or contract it became)
create or replace function public.capture_file(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; c public.captures; ok boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into c from public.captures where id = p_id;
  if c.id is null then return public._err('not_found'); end if;
  ok := public._capture_acts(s, c)
    or exists (select 1 from public.invoices i join public.purchase_orders o on o.id = i.po_id join public.budget_lines l on l.id = o.line_id
      where i.capture_id = c.id and public._bud_line_sees(s, l))
    or exists (select 1 from public.contracts k join public.budget_lines l on l.id = k.line_id where k.capture_id = c.id and public._bud_line_sees(s, l));
  if not ok then return public._err('not_found'); end if;
  return jsonb_build_object('ok', true, 'name', c.name, 'mime', c.mime, 'data', replace(encode(c.data, 'base64'), E'\n', ''));
end $$;

-- ---------------------------------------------------------------- contracts
create or replace function public.contract_save(p_session text, p_slug text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; k public.contracts; l public.budget_lines; c public.captures; kid uuid; val numeric; x jsonb; i int := 0; tot numeric := 0;
  sd date; ed date; nd date;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  select * into l from public.budget_lines where id::text = coalesce(p->>'line', '') and event_id = e.id;
  if l.id is null then return public._err('bad_input'); end if;
  if not public._bud_line_sees(s, l) then
    perform public._audit_ev(s.name, s.role, 'Încercare contract', e.name || ': ' || coalesce(p->>'supplier', ''), 'denied', e.id);
    return public._err('permission_denied');
  end if;
  if coalesce(p->>'id', '') <> '' then
    select * into k from public.contracts where id::text = p->>'id' and event_id = e.id for update;
    if k.id is null then return public._err('not_found'); end if;
    if k.status <> 'draft' then return public._err('contract_locked'); end if;
  end if;
  begin val := round((p->>'value')::numeric, 2); sd := nullif(p->>'starts_on', '')::date; ed := nullif(p->>'ends_on', '')::date; nd := nullif(p->>'notice_on', '')::date;
  exception when others then return public._err('bad_input'); end;
  if val is null or val <= 0 or length(btrim(coalesce(p->>'supplier', ''))) < 2 or length(btrim(coalesce(p->>'title', ''))) < 3 or (sd is not null and ed is not null and ed < sd) then
    return public._err('bad_input');
  end if;
  -- the payment schedule adds up to the value
  if jsonb_typeof(p->'payments') = 'array' and jsonb_array_length(p->'payments') > 0 then
    for x in select * from jsonb_array_elements(p->'payments') loop
      begin tot := tot + round((x->>'amount')::numeric, 2); perform nullif(x->>'due_on', '')::date; exception when others then return public._err('bad_input'); end;
      if coalesce((x->>'amount')::numeric, 0) <= 0 or length(btrim(coalesce(x->>'label', ''))) < 2 then return public._err('bad_input'); end if;
    end loop;
    if abs(tot - val) > 1 then return public._err('schedule_sum') || jsonb_build_object('sum', tot, 'value', val); end if;
  end if;
  if coalesce(p->>'capture', '') <> '' then
    select * into c from public.captures where id::text = p->>'capture' and event_id = e.id;
    if c.id is null or not public._capture_acts(s, c) then return public._err('not_found'); end if;
  end if;
  if k.id is null then
    insert into public.contracts(event_id, line_id, supplier, supplier_tax_id, title, value, starts_on, ends_on, notice_on, capture_id, doc_page, note, created_by, created_name)
    values (e.id, l.id, btrim(p->>'supplier'), nullif(btrim(coalesce(p->>'tax_id', '')), ''), btrim(p->>'title'), val, sd, ed, nd, c.id,
      (select id from public.doc_pages d where d.id::text = coalesce(p->>'doc', '') and d.event_id = e.id and public._doc_sees(s, d)),
      nullif(left(btrim(coalesce(p->>'note', '')), 300), ''), s.id, s.name)
    returning id into kid;
    perform public._audit_ev(s.name, s.role, 'Contract nou', e.name || ': ' || btrim(p->>'supplier') || ' · ' || public._bud_eur(val) || ' · ' || l.name, 'allowed', e.id);
  else
    update public.contracts set line_id = l.id, supplier = btrim(p->>'supplier'), supplier_tax_id = nullif(btrim(coalesce(p->>'tax_id', '')), ''), title = btrim(p->>'title'),
      value = val, starts_on = sd, ends_on = ed, notice_on = nd, capture_id = coalesce(c.id, capture_id), note = nullif(left(btrim(coalesce(p->>'note', '')), 300), ''), updated_at = now()
      where id = k.id returning id into kid;
    perform public._audit_ev(s.name, s.role, 'Contract schimbat', e.name || ': ' || btrim(p->>'supplier') || ' · ' || public._bud_eur(val), 'allowed', e.id);
  end if;
  delete from public.contract_payments where contract_id = kid;
  if jsonb_typeof(p->'payments') = 'array' then
    for x in select * from jsonb_array_elements(p->'payments') loop
      i := i + 1;
      insert into public.contract_payments(contract_id, seq, label, amount, due_on) values (kid, i, left(btrim(x->>'label'), 120), round((x->>'amount')::numeric, 2), nullif(x->>'due_on', '')::date);
    end loop;
  end if;
  if c.id is not null then update public.captures set status = 'filed', contract_id = kid, placed_by = s.name, placed_at = now(), note = null where id = c.id; end if;
  return jsonb_build_object('ok', true, 'id', kid);
end $$;

-- sending it for approval raises its order (029's rules: at once within the line and the limit, else finance decides)
create or replace function public.contract_submit(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; k public.contracts; l public.budget_lines; e public.events; res jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into k from public.contracts where id = p_id for update;
  select * into l from public.budget_lines where id = k.line_id;
  if k.id is null or l.id is null or not public._bud_line_sees(s, l) then return public._err('not_found'); end if;
  if k.status <> 'draft' then return public._err('contract_locked'); end if;
  select * into e from public.events where id = k.event_id;
  res := public.po_create(p_session, e.slug, jsonb_build_object('line', l.id, 'supplier', k.supplier, 'description', 'Contract: ' || k.title, 'amount', k.value,
    'doc', k.doc_page, 'needed_by', k.starts_on));
  if not coalesce((res->>'ok')::boolean, false) then return res; end if;
  update public.purchase_orders set supplier_tax_id = k.supplier_tax_id where id = (res->>'id')::uuid;
  update public.contracts set po_id = (res->>'id')::uuid, status = case when res->>'status' = 'approved' then 'approved' else 'pending' end, updated_at = now() where id = k.id;
  return res;
end $$;

create or replace function public.contract_sign(p_session text, p_id uuid, p_signed_on date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; k public.contracts; l public.budget_lines; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into k from public.contracts where id = p_id for update;
  select * into l from public.budget_lines where id = k.line_id;
  if k.id is null or l.id is null or not public._bud_line_sees(s, l) then return public._err('not_found'); end if;
  if k.status <> 'approved' then return public._err('not_approved'); end if;
  select * into e from public.events where id = k.event_id;
  update public.contracts set status = 'signed', signed_on = coalesce(p_signed_on, current_date), updated_at = now() where id = k.id;
  perform public._audit_ev(s.name, s.role, 'Contract semnat', e.name || ': ' || k.supplier || ' · ' || public._bud_eur(k.value), 'allowed', e.id);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.contract_cancel(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; k public.contracts; l public.budget_lines; e public.events; res jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into k from public.contracts where id = p_id for update;
  select * into l from public.budget_lines where id = k.line_id;
  if k.id is null or l.id is null or not public._bud_line_sees(s, l) then return public._err('not_found'); end if;
  if k.status = 'cancelled' then return public._err('request_closed'); end if;
  if k.po_id is not null then
    if exists (select 1 from public.invoices where po_id = k.po_id and status <> 'rejected') then return public._err('has_invoices'); end if;
    res := public.po_cancel(p_session, k.po_id);
    if not coalesce((res->>'ok')::boolean, false) and res->>'error' <> 'bad_input' then return res; end if;
  end if;
  select * into e from public.events where id = k.event_id;
  update public.contracts set status = 'cancelled', updated_at = now() where id = k.id;
  perform public._audit_ev(s.name, s.role, 'Contract anulat', e.name || ': ' || k.supplier, 'allowed', e.id);
  return jsonb_build_object('ok', true);
end $$;

-- an order decided: its contract follows it, and an invoice waiting for it files itself
create or replace function public._po_after_decide()
returns trigger language plpgsql security definer set search_path = public as $$
declare c record; res jsonb;
begin
  if new.status = old.status then return new; end if;
  if new.status = 'approved' then
    update public.contracts set status = 'approved', updated_at = now() where po_id = new.id and status = 'pending';
    for c in select * from public.captures where po_id = new.id and status = 'waiting' loop
      res := public._invoice_insert(new.id, c.fields, c.id, c.sent_by, coalesce(c.placed_by, c.sent_name));
      if coalesce((res->>'ok')::boolean, false) then
        update public.captures set status = 'filed', invoice_id = (res->>'id')::uuid, note = null where id = c.id;
      else
        update public.captures set status = 'to_place', po_id = null, note = 'Nu am putut pune factura pe comandă: alege tu.' where id = c.id;
      end if;
    end loop;
  elsif new.status in ('declined', 'cancelled') then
    update public.contracts set status = 'draft', po_id = null, note = coalesce(note, 'Comanda contractului a fost refuzată.'), updated_at = now()
      where po_id = new.id and status in ('pending', 'approved');
    update public.captures set status = 'to_place', po_id = null, note = 'Comanda a fost refuzată: alege altă linie sau pune documentul deoparte.' where po_id = new.id and status = 'waiting';
  end if;
  return new;
end $$;
drop trigger if exists purchase_orders_decide on public.purchase_orders;
create trigger purchase_orders_decide after update of status on public.purchase_orders for each row execute function public._po_after_decide();

-- ---------------------------------------------------------------- the screen: what waits, contracts, payments due
create or replace function public._capture_json(s public.staff, c public.captures)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'status', c.status, 'kind', c.kind, 'found', c.found, 'name', c.name, 'mime', c.mime, 'size', c.size,
    'source', c.source, 'sent_by', split_part(c.sent_name, ' ·', 1), 'mine', c.sent_by = s.id, 'at', c.created_at, 'read', c.read, 'read_model', c.read_model,
    'checks', c.checks, 'guess', c.guess, 'fields', c.fields, 'note', c.note, 'dept', (select name from public.teams where id = public._dept_of(c.team_id)),
    'invoice', c.invoice_id, 'contract', c.contract_id, 'po', (select public._po_label(o) from public.purchase_orders o where o.id = c.po_id),
    'filed_on', (select public._po_label(o) from public.invoices i join public.purchase_orders o on o.id = i.po_id where i.id = c.invoice_id),
    'placed_by', split_part(c.placed_by, ' ·', 1), 'placed_at', c.placed_at)
$$;
create or replace function public.capture_get(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; c public.captures;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into c from public.captures where id = p_id;
  if c.id is null or not public._capture_acts(s, c) then return public._err('not_found'); end if;
  return jsonb_build_object('ok', true, 'capture', public._capture_json(s, c));
end $$;
create or replace function public.console_invoices(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; all_ boolean; today date := (now() at time zone 'Europe/Bucharest')::date;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if not public._bud_reads(s, e.id) then return public._err('permission_denied'); end if;
  all_ := public._bud_all(s, e.id);
  return jsonb_build_object('ok', true,
    'can', jsonb_build_object('all', all_, 'pay', s.role in ('owner', 'finance'), 'reader', public._reader_on(), 'me', s.id),
    'my_dept', public._my_dept(s, e.id),
    'depts', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.sort, t.created_at), '[]'::jsonb) from public.teams t
      where t.event_id = e.id and t.parent_id is null and (all_ or public._dept_reads_lines(s, t.id))),
    'captures', (select coalesce(jsonb_agg(public._capture_json(s, c) order by (c.status in ('to_place', 'reading', 'waiting')) desc, c.created_at desc), '[]'::jsonb)
      from (select c0.id from public.captures c0 where c0.event_id = e.id and public._capture_acts(s, c0)
              and (c0.status in ('to_place', 'reading', 'waiting') or c0.created_at > now() - interval '30 days') order by c0.created_at desc limit 60) ids
        join public.captures c on c.id = ids.id),
    -- orders a document may go on, and lines a new order may go on (only what the person keeps)
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'number', public._po_label(o), 'supplier', o.supplier, 'tax_id', o.supplier_tax_id, 'description', o.description,
        'amount', o.amount, 'room', o.amount - public._po_billed(o.id), 'line', l.name, 'dept', (select name from public.teams where id = public._dept_of(l.team_id))) order by o.number desc), '[]'::jsonb)
      from public.purchase_orders o join public.budget_lines l on l.id = o.line_id where o.event_id = e.id and o.status = 'approved' and public._bud_line_sees(s, l)),
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'dept', (select name from public.teams where id = public._dept_of(l.team_id)),
        'left', public._bud_left(l.id)) order by l.sort), '[]'::jsonb)
      from public.budget_lines l where l.event_id = e.id and public._bud_line_sees(s, l)),
    'contracts', (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'supplier', k.supplier, 'tax_id', k.supplier_tax_id, 'title', k.title, 'value', k.value,
        'starts_on', k.starts_on, 'ends_on', k.ends_on, 'signed_on', k.signed_on, 'notice_on', k.notice_on, 'status', k.status, 'note', k.note,
        'line', k.line_id, 'line_name', l.name, 'dept', (select name from public.teams where id = public._dept_of(l.team_id)),
        'po', k.po_id, 'po_label', (select public._po_label(o) from public.purchase_orders o where o.id = k.po_id),
        'po_request', (select o.request_id from public.purchase_orders o where o.id = k.po_id and o.status = 'pending'),
        'approver', (select split_part(st2.name, ' ·', 1) from public.purchase_orders o join public.staff_requests r on r.id = o.request_id join public.staff st2 on st2.id = r.approver
          where o.id = k.po_id and r.status = 'open'),
        'capture', k.capture_id, 'doc', (select jsonb_build_object('id', d.id, 'title', d.title) from public.doc_pages d where d.id = k.doc_page and d.archived_at is null and public._doc_sees(s, d)),
        'invoiced', coalesce((select sum(i.amount) from public.invoices i where i.po_id = k.po_id and i.status <> 'rejected'), 0),
        'paid', coalesce((select sum(i.amount) from public.invoices i where i.po_id = k.po_id and i.status = 'paid'), 0),
        'payments', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'label', p.label, 'amount', p.amount, 'due_on', p.due_on, 'invoice', p.invoice_id,
            'invoice_number', i.number, 'invoice_status', i.status, 'late', p.invoice_id is null and p.due_on < today) order by p.seq), '[]'::jsonb)
          from public.contract_payments p left join public.invoices i on i.id = p.invoice_id where p.contract_id = k.id))
        order by (k.status = 'cancelled'), l.sort, k.supplier), '[]'::jsonb)
      from public.contracts k join public.budget_lines l on l.id = k.line_id where k.event_id = e.id and public._bud_line_sees(s, l)),
    'done', (select coalesce(jsonb_agg(x order by x->>'at' desc), '[]'::jsonb) from (
        select jsonb_build_object('id', i.id, 'supplier', o.supplier, 'number', i.number, 'amount', i.amount, 'status', i.status, 'paid_on', i.paid_on, 'note', i.note,
          'at', coalesce(i.paid_on::text, i.created_at::text), 'po', public._po_label(o), 'line', l.name, 'dept', (select name from public.teams where id = public._dept_of(l.team_id)),
          'capture', i.capture_id) as x
        from public.invoices i join public.purchase_orders o on o.id = i.po_id join public.budget_lines l on l.id = o.line_id
        where i.event_id = e.id and i.status in ('paid', 'rejected') and public._bud_line_sees(s, l) order by i.created_at desc limit 80) y),
    -- what is due: invoices not paid yet, and contract payments with no invoice yet
    'due', (select coalesce(jsonb_agg(x order by x->>'due_on' nulls last), '[]'::jsonb) from (
        select jsonb_build_object('kind', 'invoice', 'id', i.id, 'supplier', o.supplier, 'number', i.number, 'amount', i.amount, 'due_on', i.due_on, 'status', i.status,
          'late', i.due_on < today, 'po', public._po_label(o), 'line', l.name, 'dept', (select name from public.teams where id = public._dept_of(l.team_id)),
          'capture', i.capture_id, 'can_confirm', public._runs_event(s, e.id) or s.role = 'owner' or (l.team_id is not null and public._leads_team(s, l.team_id)) or o.requested_by = s.id) as x
        from public.invoices i join public.purchase_orders o on o.id = i.po_id join public.budget_lines l on l.id = o.line_id
        where i.event_id = e.id and i.status in ('received', 'confirmed') and public._bud_line_sees(s, l)
        union all
        select jsonb_build_object('kind', 'expected', 'id', p.id, 'supplier', k.supplier, 'number', null, 'amount', p.amount, 'due_on', p.due_on, 'status', 'expected',
          'late', p.due_on < today, 'label', p.label, 'contract', k.id, 'line', l.name, 'dept', (select name from public.teams where id = public._dept_of(l.team_id)))
        from public.contract_payments p join public.contracts k on k.id = p.contract_id join public.budget_lines l on l.id = k.line_id
        where k.event_id = e.id and k.status in ('approved', 'signed') and p.invoice_id is null and public._bud_line_sees(s, l)) y));
end $$;

-- ---------------------------------------------------------------- Telegram: a photo or PDF sent to the bot
create or replace function public._tg_file(p_chat bigint, p_from bigint, m jsonb, me public.staff)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.telegram_groups; ev uuid; tm uuid; fid text; mime text; nm text; sz int; mid bigint := (m->>'message_id')::bigint; d jsonb;
begin
  if m#>>'{chat,type}' = 'private' then
    if me.id is null then
      perform public._tg_send(p_chat, 'Leagă-ți întâi contul din UAN › Notificări › Telegram; apoi trimite-mi documentul.', null, 'file', null, mid);
      return jsonb_build_object('ok', true);
    end if;
    -- the edition: the nearest one whose budget the person reads
    select e.id into ev from public.events e where public._bud_reads(me, e.id) and not e.draft and coalesce(e.ends_at, e.starts_at) > now() - interval '30 days'
    order by e.starts_at limit 1;
    if ev is null then
      perform public._tg_send(p_chat, 'Nu lucrezi la nicio ediție cu buget în UAN.', null, 'file', null, mid);
      return jsonb_build_object('ok', true);
    end if;
    tm := public._my_dept(me, ev);
  else
    select * into g from public.telegram_groups where chat_id = p_chat;
    if g.team_id is null then return jsonb_build_object('ok', true, 'ignored', true); end if;
    select event_id into ev from public.teams where id = g.team_id;
    tm := g.team_id;
    if me.id is null or not public._bud_reads(me, ev) then
      perform public._tg_send(p_chat, 'Ca să trimiți documente în UAN, leagă-ți contul din UAN › Notificări › Telegram.', null, 'file', null, mid);
      return jsonb_build_object('ok', true);
    end if;
  end if;
  if m ? 'photo' then
    d := m->'photo'->(jsonb_array_length(m->'photo') - 1);
    fid := d->>'file_id'; mime := 'image/jpeg'; nm := 'foto-' || mid || '.jpg'; sz := (d->>'file_size')::int;
  else
    fid := m#>>'{document,file_id}'; mime := lower(coalesce(m#>>'{document,mime_type}', '')); nm := m#>>'{document,file_name}'; sz := (m#>>'{document,file_size}')::int;
  end if;
  if fid is null or mime not in ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf') then
    perform public._tg_send(p_chat, 'Trimite o poză sau un PDF al documentului.', null, 'file', null, mid);
    return jsonb_build_object('ok', true);
  end if;
  if coalesce(sz, 0) > 10485760 then
    perform public._tg_send(p_chat, 'Fișierul e prea mare: cel mult 10 MB.', null, 'file', null, mid);
    return jsonb_build_object('ok', true);
  end if;
  insert into public.telegram_fetch(chat_id, message_id, file_id, mime, name, size, staff_id, event_id, team_id) values (p_chat, mid, fid, mime, nm, sz, me.id, ev, tm);
  perform public._tg_send(p_chat, case when public._reader_on() then 'Am primit documentul. Îl citesc…' else 'Am primit documentul. Îl găsești în UAN › Buget › Facturi, la „De verificat”.' end, null, 'file', null, mid);
  return jsonb_build_object('ok', true);
end $$;

-- tg_handle (redefined from 028): a photo or a PDF goes to _tg_file before the commands
create or replace function public.tg_handle(p_update jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid bigint := (p_update->>'update_id')::bigint; m jsonb; chat bigint; from_id bigint; me public.staff; txt text; cmd text; arg text;
begin
  if uid is not null then
    if exists (select 1 from public.telegram_updates where update_id = uid) then return jsonb_build_object('ok', true, 'dup', true); end if;
    insert into public.telegram_updates(update_id) values (uid);
  end if;
  if p_update ? 'my_chat_member' then
    if p_update#>>'{my_chat_member,new_chat_member,status}' in ('left', 'kicked') then
      delete from public.telegram_groups where chat_id = (p_update#>>'{my_chat_member,chat,id}')::bigint;
    end if;
    return jsonb_build_object('ok', true);
  end if;
  if p_update ? 'callback_query' then return public._tg_callback(p_update->'callback_query'); end if;
  m := p_update->'message';
  if m is null then return jsonb_build_object('ok', true, 'ignored', true); end if;
  chat := (m#>>'{chat,id}')::bigint;
  if m ? 'migrate_to_chat_id' then
    update public.telegram_groups set chat_id = (m->>'migrate_to_chat_id')::bigint where chat_id = chat;
    return jsonb_build_object('ok', true);
  end if;
  from_id := (m#>>'{from,id}')::bigint;
  select s.* into me from public.telegram_links l join public.staff s on s.id = l.staff_id where l.tg_user = from_id and s.active;
  if m ? 'photo' or m ? 'document' then return public._tg_file(chat, from_id, m, me); end if;
  txt := btrim(coalesce(m->>'text', ''));
  if txt ~ '^/[A-Za-z_]+' then
    cmd := lower(substring(txt from '^/([A-Za-z_]+)'));
    arg := btrim(regexp_replace(txt, '^/\S+\s*', ''));
  end if;
  if m#>>'{chat,type}' = 'private' then return public._tg_private(chat, from_id, m, me, cmd, arg); end if;
  return public._tg_group(chat, from_id, m, me, cmd, arg, txt);
end $$;

create or replace function public.tg_fetch_take(p_limit int default 5)
returns jsonb language sql security definer set search_path = public as $$
  with x as (select id from public.telegram_fetch where done_at is null and attempts < 3 and (taken_at is null or taken_at < now() - interval '2 minutes')
             order by id limit greatest(1, least(coalesce(p_limit, 5), 20)) for update skip locked),
  u as (update public.telegram_fetch f set taken_at = now(), attempts = f.attempts + 1 from x where f.id = x.id returning f.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'file_id', file_id, 'mime', mime, 'name', name) order by id), '[]'::jsonb) from u
$$;
create or replace function public.tg_fetch_done(p_id bigint, p_data text, p_mime text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare f public.telegram_fetch; me public.staff; bin bytea; res jsonb; mime text;
begin
  select * into f from public.telegram_fetch where id = p_id and done_at is null for update;
  if f.id is null then return public._err('not_found'); end if;
  select * into me from public.staff where id = f.staff_id;
  begin bin := decode(coalesce(p_data, ''), 'base64'); exception when others then bin := null; end;
  mime := coalesce(nullif(lower(p_mime), ''), f.mime);
  if bin is null or length(bin) < 100 or length(bin) > 10485760 or mime not in ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf') then
    update public.telegram_fetch set done_at = now(), error = 'bad_file' where id = f.id;
    perform public._tg_send(f.chat_id, 'Nu am putut deschide fișierul. Trimite o poză sau un PDF.', null, 'file', null, f.message_id);
    return public._err('bad_input');
  end if;
  res := public._capture_new(f.event_id, f.team_id, 'auto', f.name, mime, bin, 'telegram', me, f.chat_id, f.message_id);
  update public.telegram_fetch set done_at = now(), capture_id = (res->>'id')::uuid where id = f.id;
  if coalesce((res->>'same_file')::boolean, false) then
    perform public._tg_send(f.chat_id, 'Documentul acesta l-am primit deja.', null, 'file', null, f.message_id);
  end if;
  return res;
end $$;
create or replace function public.tg_fetch_fail(p_id bigint, p_error text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare f public.telegram_fetch;
begin
  update public.telegram_fetch set error = left(coalesce(p_error, ''), 300), taken_at = null where id = p_id and done_at is null returning * into f;
  if f.id is null then return public._err('not_found'); end if;
  if f.attempts >= 3 then
    update public.telegram_fetch set done_at = now() where id = f.id;
    perform public._tg_send(f.chat_id, 'Nu am putut descărca fișierul din Telegram. Încearcă din nou.', null, 'file', null, f.message_id);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- rights
revoke execute on function public._ro_cui_ok(text) from public, anon, authenticated;
revoke execute on function public._cui_digits(text) from public, anon, authenticated;
revoke execute on function public._sup_norm(text) from public, anon, authenticated;
revoke execute on function public._inv_no(text) from public, anon, authenticated;
revoke execute on function public._po_billed(uuid) from public, anon, authenticated;
revoke execute on function public._reader_on() from public, anon, authenticated;
revoke execute on function public._capture_acts(public.staff, public.captures) from public, anon, authenticated;
revoke execute on function public._my_dept(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._capture_new(uuid, uuid, text, text, text, bytea, text, public.staff, bigint, bigint) from public, anon, authenticated;
revoke execute on function public._invoice_insert(uuid, jsonb, uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public._capture_process(uuid) from public, anon, authenticated;
revoke execute on function public._capture_tell(public.captures, jsonb) from public, anon, authenticated;
revoke execute on function public._po_after_decide() from public, anon, authenticated;
revoke execute on function public._tg_file(bigint, bigint, jsonb, public.staff) from public, anon, authenticated;
revoke execute on function public._capture_json(public.staff, public.captures) from public, anon, authenticated;
-- the reader's and the bot's side
revoke execute on function public.reader_set(boolean) from public, anon, authenticated;
revoke execute on function public.capture_take(int) from public, anon, authenticated;
revoke execute on function public.capture_read_done(uuid, jsonb, text) from public, anon, authenticated;
revoke execute on function public.capture_read_fail(uuid, text) from public, anon, authenticated;
revoke execute on function public.tg_handle(jsonb) from public, anon, authenticated;
revoke execute on function public.tg_fetch_take(int) from public, anon, authenticated;
revoke execute on function public.tg_fetch_done(bigint, text, text) from public, anon, authenticated;
revoke execute on function public.tg_fetch_fail(bigint, text) from public, anon, authenticated;
grant execute on function public.reader_set(boolean) to service_role;
grant execute on function public.capture_take(int) to service_role;
grant execute on function public.capture_read_done(uuid, jsonb, text) to service_role;
grant execute on function public.capture_read_fail(uuid, text) to service_role;
grant execute on function public.tg_handle(jsonb) to service_role;
grant execute on function public.tg_fetch_take(int) to service_role;
grant execute on function public.tg_fetch_done(bigint, text, text) to service_role;
grant execute on function public.tg_fetch_fail(bigint, text) to service_role;
-- the screens
grant execute on function public.capture_add(text, text, jsonb) to anon, authenticated;
grant execute on function public.capture_place(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.capture_discard(text, uuid, text) to anon, authenticated;
grant execute on function public.capture_file(text, uuid) to anon, authenticated;
grant execute on function public.capture_get(text, uuid) to anon, authenticated;
grant execute on function public.contract_save(text, text, jsonb) to anon, authenticated;
grant execute on function public.contract_submit(text, uuid) to anon, authenticated;
grant execute on function public.contract_sign(text, uuid, date) to anon, authenticated;
grant execute on function public.contract_cancel(text, uuid) to anon, authenticated;
grant execute on function public.console_invoices(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- the demo (service role only; after the budget seed): the supplier contracts behind
-- Beach, Please! 2027's orders, signed, with their payment schedules, the tax IDs of their suppliers (invented, with valid control
-- digits) and the first invoices matched to the payments they settle
create or replace function public._uan_papers_seed()
returns jsonb language plpgsql security definer set search_path = public as $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027'); man public.staff; r record; iv record; po_ public.purchase_orders; kid uuid; x jsonb; i int; n int := 0;
begin
  if bp is null then return jsonb_build_object('ok', false, 'error', 'no_event'); end if;
  if exists (select 1 from public.contracts where event_id = bp) then return jsonb_build_object('ok', true, 'seeded', false); end if;
  if not exists (select 1 from public.purchase_orders where event_id = bp) then return jsonb_build_object('ok', false, 'error', 'no_budget'); end if;
  select * into man from public.staff where pin = '202601';
  update public.purchase_orders po2 set supplier_tax_id = t.tax from (values ('Scena Pro SRL', 'RO39182749'), ('Sound & Light Pro SRL', 'RO27640532'), ('Electro Event SRL', 'RO33559107'),
      ('Gard Mobil SRL', 'RO41207837'), ('EcoSan Grup', 'RO30971641'), ('SecurPro SRL', 'RO28514478'), ('RadioLink', 'RO43860254'), ('LED Vision SRL', 'RO44771082')) as t(sup, tax)
    where po2.event_id = bp and po2.supplier = t.sup;
  update public.invoices inv set supplier_tax_id = po2.supplier_tax_id from public.purchase_orders po2 where po2.id = inv.po_id and inv.event_id = bp;
  for r in select * from (values
      ('Scena Pro SRL', 'Main Stage și Stage B: închiriere, montaj și demontaj', date '2027-06-25', date '2027-07-14', date '2027-04-30',
        '[{"label":"Avans 30% la semnare","pct":30,"due":"+28"},{"label":"40% la începutul montajului","pct":40,"due":"2027-06-25"},{"label":"30% după demontaj","pct":30,"due":"2027-07-31"}]'),
      ('Sound & Light Pro SRL', 'Sunet și lumini pentru toate scenele, cu echipa tehnică', date '2027-07-01', date '2027-07-12', date '2027-05-15',
        '[{"label":"Avans 30% la semnare","pct":30,"due":"+20"},{"label":"50% la montaj","pct":50,"due":"2027-06-30"},{"label":"20% după festival","pct":20,"due":"2027-07-31"}]'),
      ('Electro Event SRL', 'Generatoare și distribuție, 5 zile și montajul', date '2027-06-28', date '2027-07-13', date '2027-05-01',
        '[{"label":"Avans 30% la semnare","pct":30,"due":"-7"},{"label":"70% după festival","pct":70,"due":"2027-07-20"}]'),
      ('Gard Mobil SRL', 'Garduri, porți și culoare de acces', date '2027-06-30', date '2027-07-13', null,
        '[{"label":"50% la semnare","pct":50,"due":"+10"},{"label":"50% după demontaj","pct":50,"due":"2027-07-20"}]'),
      ('EcoSan Grup', 'Toalete ecologice, cu golire zilnică', date '2027-07-05', date '2027-07-12', null,
        '[{"label":"Integral după festival","pct":100,"due":"2027-07-20"}]'),
      ('SecurPro SRL', 'Pază și control acces, 5 zile', date '2027-07-06', date '2027-07-12', date '2027-05-31',
        '[{"label":"Avans 20% la semnare","pct":20,"due":"+21"},{"label":"80% după festival","pct":80,"due":"2027-07-25"}]'),
      ('RadioLink', 'Stații radio, 400 de bucăți, cu încărcătoare', date '2027-07-01', date '2027-07-13', null,
        '[{"label":"Integral la livrare","pct":100,"due":"-23"}]')) as t(sup, title, sd, ed, nd, plan) loop
    select * into po_ from public.purchase_orders where event_id = bp and supplier = r.sup and status = 'approved' order by number limit 1;
    if po_.id is null then continue; end if;
    insert into public.contracts(event_id, line_id, po_id, supplier, supplier_tax_id, title, value, starts_on, ends_on, signed_on, notice_on, status, doc_page, created_by, created_name, created_at)
    values (bp, po_.line_id, po_.id, po_.supplier, po_.supplier_tax_id, r.title, po_.amount, r.sd, r.ed, (po_.created_at at time zone 'Europe/Bucharest')::date + 1, r.nd, 'signed', po_.doc_page,
      po_.requested_by, po_.requested_name, po_.created_at)
    returning id into kid;
    i := 0;
    for x in select * from jsonb_array_elements(r.plan::jsonb) loop
      i := i + 1;
      insert into public.contract_payments(contract_id, seq, label, amount, due_on)
      values (kid, i, x->>'label', round(po_.amount * (x->>'pct')::numeric / 100, 2),
        case when x->>'due' ~ '^[+-]' then current_date + (x->>'due')::int else (x->>'due')::date end);
    end loop;
    -- the invoices already in: they settle the payment with their amount
    for iv in select id, amount from public.invoices where po_id = po_.id order by issued_on, created_at loop
      update public.contract_payments set invoice_id = iv.id where id = (select p.id from public.contract_payments p
        where p.contract_id = kid and p.invoice_id is null and abs(p.amount - iv.amount) <= 1 order by p.seq limit 1);
    end loop;
    update public.invoices i2 set payment_id = p.id, due_on = coalesce(p.due_on, i2.due_on) from public.contract_payments p where p.invoice_id = i2.id and p.contract_id = kid;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'contracts', n, 'payments', (select count(*) from public.contract_payments p join public.contracts k on k.id = p.contract_id where k.event_id = bp));
end $$;
revoke execute on function public._uan_papers_seed() from public, anon, authenticated;
