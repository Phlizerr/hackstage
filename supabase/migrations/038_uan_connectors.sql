-- UAN connectors (13 Dec 2026, step 8 of the plan, third part): numbers come in from the systems that already hold them, so
-- nobody types them twice. e-Factura: the XML of a Romanian e-invoice (UBL 2.1, CIUS-RO), as downloaded from the SPV or sent
-- by the supplier, is read exactly by the database (_efactura_read: no AI, no guessing) and goes through the same filing as a
-- photographed invoice (_capture_process: duplicate, checks, order, filing or a question); it arrives uploaded in UAN (the
-- browser takes the invoice out of the SPV's ZIP) or sent to the Telegram bot. Bank statements: finance imports the account's
-- CSV (columns matched in the browser); each line is kept once (bank_lines, by its fingerprint), outgoing payments are matched
-- to the unpaid invoices they pay (amount to the cent, then the invoice number, the supplier's name or tax ID in the details)
-- and mark them paid on the booking date; incoming money is matched to traders' and sponsors' payments by name; what stays
-- unmatched waits for a person (link it, or set it aside with a note: a bank fee, a transfer between accounts).

-- ---------------------------------------------------------------- e-Factura (UBL), read exactly
-- the text of the first element named so (any namespace prefix); leaves only, so no nested markup
create or replace function public._xml_leaf(x text, tag text)
returns text language sql immutable as $$
  select nullif(btrim(replace(replace(replace(replace(replace(
    (regexp_match(x, '<(?:[A-Za-z0-9_]+:)?' || tag || '(?:\s[^>]*)?>([^<]*)</(?:[A-Za-z0-9_]+:)?' || tag || '>'))[1],
    '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&apos;', ''''), '&amp;', '&')), '')
$$;
-- what is inside the first element named so (between its opening and its closing tag)
create or replace function public._xml_block(x text, tag text)
returns text language plpgsql immutable as $$
declare a int; b int; m text[];
begin
  m := regexp_match(x, '(<(?:[A-Za-z0-9_]+:)?' || tag || '(?:\s[^>]*)?>)');
  if m is null then return null; end if;
  a := strpos(x, m[1]) + length(m[1]);
  m := regexp_match(substr(x, a), '(</(?:[A-Za-z0-9_]+:)?' || tag || '>)');
  if m is null then return null; end if;
  b := strpos(substr(x, a), m[1]);
  return substr(x, a, b - 1);
end $$;
create or replace function public._xml_num(v text)
returns numeric language plpgsql immutable as $$
begin return round(nullif(btrim(v), '')::numeric, 2); exception when others then return null; end $$;
create or replace function public._xml_date(v text)
returns date language plpgsql immutable as $$
begin return case when v ~ '^\d{4}-\d{2}-\d{2}$' then v::date end; exception when others then return null; end $$;

-- the reading of an e-Factura, in the same shape as the reader's (supabase/functions/reader/reader.js), or null if it isn't one
create or replace function public._efactura_read(x text)
returns jsonb language plpgsql immutable as $$
declare head text; sup text; buy text; tot text; cur text; net numeric; gross numeric; num text; iss text; due text; ref text; sname text; stax text; bname text; btax text; iban text;
begin
  if x is null or x !~ 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2' then return null; end if;
  -- the document's own fields come before the parties and the lines
  head := split_part(split_part(x, 'AccountingSupplierParty', 1), 'InvoiceLine', 1);
  sup := public._xml_block(x, 'AccountingSupplierParty'); buy := public._xml_block(x, 'AccountingCustomerParty');
  tot := public._xml_block(x, 'LegalMonetaryTotal');
  num := public._xml_leaf(head, 'ID'); iss := public._xml_leaf(head, 'IssueDate'); due := public._xml_leaf(head, 'DueDate');
  if due is null then due := public._xml_leaf(coalesce(public._xml_block(x, 'PaymentMeans'), ''), 'PaymentDueDate'); end if;
  cur := upper(public._xml_leaf(head, 'DocumentCurrencyCode'));
  ref := public._xml_leaf(coalesce(public._xml_block(head, 'OrderReference'), ''), 'ID');
  net := public._xml_num(public._xml_leaf(coalesce(tot, ''), 'TaxExclusiveAmount'));
  gross := public._xml_num(public._xml_leaf(coalesce(tot, ''), 'TaxInclusiveAmount'));
  sname := coalesce(public._xml_leaf(coalesce(public._xml_block(sup, 'PartyLegalEntity'), ''), 'RegistrationName'), public._xml_leaf(coalesce(public._xml_block(sup, 'PartyName'), ''), 'Name'));
  stax := coalesce(public._xml_leaf(coalesce(public._xml_block(sup, 'PartyTaxScheme'), ''), 'CompanyID'), public._xml_leaf(coalesce(public._xml_block(sup, 'PartyLegalEntity'), ''), 'CompanyID'));
  bname := coalesce(public._xml_leaf(coalesce(public._xml_block(buy, 'PartyLegalEntity'), ''), 'RegistrationName'), public._xml_leaf(coalesce(public._xml_block(buy, 'PartyName'), ''), 'Name'));
  btax := coalesce(public._xml_leaf(coalesce(public._xml_block(buy, 'PartyTaxScheme'), ''), 'CompanyID'), public._xml_leaf(coalesce(public._xml_block(buy, 'PartyLegalEntity'), ''), 'CompanyID'));
  iban := public._xml_leaf(coalesce(public._xml_block(coalesce(public._xml_block(x, 'PaymentMeans'), ''), 'PayeeFinancialAccount'), ''), 'ID');
  if num is null or net is null or gross is null then return null; end if;
  return jsonb_build_object('type', 'invoice', 'source', 'efactura',
    'supplier', jsonb_build_object('name', sname, 'tax_id', stax), 'buyer', jsonb_build_object('name', bname, 'tax_id', btax),
    'number', num, 'issued_on', public._xml_date(iss), 'due_on', public._xml_date(due), 'currency', cur,
    'net', net, 'vat', gross - net, 'total', gross, 'exchange_rate', null, 'iban', iban, 'order_ref', ref,
    'title', null, 'value', null, 'starts_on', null, 'ends_on', null, 'signed_on', null, 'notice', null, 'payments', '[]'::jsonb,
    'printed', jsonb_build_object('supplier', sname, 'tax_id', stax, 'number', num, 'issued_on', iss, 'due_on', due, 'currency', cur,
      'net', net::text, 'vat', (gross - net)::text, 'total', gross::text, 'order_ref', ref, 'value', null),
    'unsure', '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- documents: an XML is an e-Factura (redefined from 034)
create or replace function public._capture_new(p_event uuid, p_team uuid, p_kind text, p_name text, p_mime text, p_bin bytea,
  p_source text, p_by public.staff, p_chat bigint default null, p_msg bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.captures; sh text := encode(sha256(p_bin), 'hex'); rd jsonb; x jsonb;
begin
  -- the same file again: the same capture
  select * into c from public.captures where event_id = p_event and sha = sh and status <> 'discarded' order by created_at limit 1;
  if c.id is not null then return jsonb_build_object('ok', true, 'id', c.id, 'status', c.status, 'same_file', true); end if;
  -- an e-Factura: read exactly here, never by the reader
  if p_mime in ('application/xml', 'text/xml') then
    begin rd := public._efactura_read(convert_from(p_bin, 'UTF8')); exception when others then rd := null; end;
    insert into public.captures(event_id, team_id, kind, status, name, mime, size, sha, data, source, tg_chat, tg_message, sent_by, sent_name, note, found, read, read_at, read_model)
    values (p_event, p_team, 'invoice', 'to_place', left(nullif(btrim(coalesce(p_name, '')), ''), 120), p_mime, length(p_bin), sh, p_bin, p_source, p_chat, p_msg, p_by.id, p_by.name,
      case when rd is null then 'Fișierul XML nu e o factură e-Factura.' end, case when rd is null then 'other' end, rd, case when rd is not null then now() end, case when rd is not null then 'e-Factura' end)
    returning * into c;
    perform public._audit_ev(p_by.name, p_by.role, 'Document primit', (select name from public.events where id = p_event) || ': ' || coalesce(c.name, c.mime) || ' · e-Factura'
      || case when p_source = 'telegram' then ' · Telegram' else '' end, 'allowed', p_event);
    x := case when rd is not null then public._capture_process(c.id) else jsonb_build_object('ok', true, 'outcome', 'other') end;
    select * into c from public.captures where id = c.id;
    perform public._capture_tell(c, x);
    return jsonb_build_object('ok', true, 'id', c.id, 'status', c.status, 'efactura', rd is not null);
  end if;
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
  if mime not in ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'application/xml', 'text/xml') then return public._err('file_type'); end if;
  if k not in ('auto', 'invoice', 'contract') then return public._err('bad_input'); end if;
  begin bin := decode(coalesce(p_doc->>'data', ''), 'base64'); exception when others then return public._err('bad_input'); end;
  if length(bin) < 100 then return public._err('bad_input'); end if;
  if length(bin) > 10485760 then return public._err('file_too_big'); end if;
  if coalesce(p_doc->>'team', '') <> '' then select id into tm from public.teams where id::text = p_doc->>'team' and event_id = e.id; end if;
  tm := coalesce(tm, public._my_dept(s, e.id));
  return public._capture_new(e.id, tm, k, p_doc->>'name', mime, bin, 'upload', s);
end $$;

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
  if fid is null or mime not in ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'application/xml', 'text/xml') then
    perform public._tg_send(p_chat, 'Trimite o poză sau un PDF al documentului, sau XML-ul unei facturi e-Factura.', null, 'file', null, mid);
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

create or replace function public.tg_fetch_done(p_id bigint, p_data text, p_mime text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare f public.telegram_fetch; me public.staff; bin bytea; res jsonb; mime text;
begin
  select * into f from public.telegram_fetch where id = p_id and done_at is null for update;
  if f.id is null then return public._err('not_found'); end if;
  select * into me from public.staff where id = f.staff_id;
  begin bin := decode(coalesce(p_data, ''), 'base64'); exception when others then bin := null; end;
  mime := coalesce(nullif(lower(p_mime), ''), f.mime);
  if bin is null or length(bin) < 100 or length(bin) > 10485760 or mime not in ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'application/xml', 'text/xml') then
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

-- ---------------------------------------------------------------- bank statements
create table if not exists public.bank_imports (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  file text, account text, currency text not null default 'EUR',
  lines int not null default 0, new_lines int not null default 0, matched int not null default 0,
  by_name text, at timestamptz not null default now()
);
create table if not exists public.bank_lines (
  id bigserial primary key,
  event_id uuid not null references public.events(id) on delete cascade,
  import_id uuid references public.bank_imports(id) on delete set null,
  booked_on date not null,
  amount numeric(14,2) not null check (amount <> 0),          -- out is negative, in is positive
  currency text not null default 'EUR',
  counterparty text, details text, ref text,
  hash text not null,
  state text not null default 'open' check (state in ('open', 'matched', 'ignored')),
  match_kind text check (match_kind in ('invoice', 'trader', 'sponsor')), match_id uuid, match_label text,
  matched_by text, matched_at timestamptz, note text,
  unique (event_id, hash)
);
create index if not exists bank_lines_event_idx on public.bank_lines(event_id, booked_on desc);
alter table public.bank_imports enable row level security;
alter table public.bank_lines enable row level security;
alter table public.invoices add column if not exists bank_line bigint references public.bank_lines(id) on delete set null;
alter table public.trader_payments add column if not exists bank_line bigint references public.bank_lines(id) on delete set null;
alter table public.sponsor_payments add column if not exists bank_line bigint references public.bank_lines(id) on delete set null;

-- what an invoice costs at the bank: its total with VAT, in its currency (an invoice typed by hand may have only its net)
create or replace function public._inv_gross(i public.invoices)
returns numeric language sql immutable as $$
  select coalesce(i.total, case when i.currency = 'EUR' then i.amount + coalesce(i.vat, 0) else i.orig_amount + coalesce(i.vat, 0) end)
$$;

-- records what a line pays or brings in; p_line's state says it was matched
create or replace function public._bank_apply(l public.bank_lines, p_kind text, p_id uuid, s public.staff)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.invoices; o public.purchase_orders; t public.traders; sp public.sponsors; lbl text; unconf boolean := false; e public.events;
begin
  select * into e from public.events where id = l.event_id;
  if p_kind = 'invoice' then
    select * into i from public.invoices where id = p_id and event_id = l.event_id for update;
    if i.id is null or i.status not in ('received', 'confirmed') then return public._err('not_found'); end if;
    if l.amount > 0 or abs(public._inv_gross(i) + l.amount) > 0.01 or coalesce(i.currency, 'EUR') <> l.currency then return public._err('amount_mismatch'); end if;
    select * into o from public.purchase_orders where id = i.po_id;
    unconf := i.status = 'received';
    update public.invoices set status = 'paid', paid_name = s.name, paid_on = l.booked_on, bank_line = l.id,
      note = case when unconf then left(coalesce(note || ' · ', '') || 'plătită înainte de confirmarea livrării', 300) else note end where id = i.id;
    lbl := o.supplier || ' · ' || i.number;
    perform public._audit_ev(s.name, s.role, 'Factură plătită', e.name || ': ' || lbl || ' · ' || public._bud_eur(i.amount) || ' · din extrasul de cont'
      || case when unconf then ' · înainte de confirmarea livrării' else '' end, 'allowed', e.id);
  elsif p_kind = 'trader' then
    select * into t from public.traders where id = p_id and event_id = l.event_id;
    if t.id is null then return public._err('not_found'); end if;
    if l.amount < 0 or l.currency <> 'EUR' then return public._err('amount_mismatch'); end if;
    insert into public.trader_payments(trader_id, amount, received_on, by_name, note, bank_line) values (t.id, l.amount, l.booked_on, split_part(s.name, ' ·', 1), 'extras de cont', l.id);
    lbl := t.name;
    perform public._audit_ev(s.name, s.role, 'Încasare', e.name || ': ' || t.name || ' · ' || public._bud_eur(l.amount) || ' · din extrasul de cont', 'allowed', e.id);
  elsif p_kind = 'sponsor' then
    select * into sp from public.sponsors where id = p_id and event_id = l.event_id;
    if sp.id is null then return public._err('not_found'); end if;
    if l.amount < 0 or l.currency <> 'EUR' then return public._err('amount_mismatch'); end if;
    insert into public.sponsor_payments(sponsor_id, amount, received_on, by_name, bank_line) values (sp.id, l.amount, l.booked_on, split_part(s.name, ' ·', 1), l.id);
    lbl := sp.name;
    perform public._audit_ev(s.name, s.role, 'Încasare', e.name || ': ' || sp.name || ' · ' || public._bud_eur(l.amount) || ' · din extrasul de cont', 'allowed', e.id);
  else return public._err('bad_input'); end if;
  update public.bank_lines set state = 'matched', match_kind = p_kind, match_id = p_id, match_label = lbl, matched_by = split_part(s.name, ' ·', 1), matched_at = now() where id = l.id;
  return jsonb_build_object('ok', true, 'kind', p_kind, 'label', lbl, 'unconfirmed', unconf);
end $$;

-- what a line most likely is: one unpaid invoice with that total (its number, then its supplier in the details), or one
-- trader or sponsor named in it; more than one possibility and it waits for a person
create or replace function public._bank_guess(l public.bank_lines)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare txt text := public._sup_norm(coalesce(l.counterparty, '') || ' ' || coalesce(l.details, '')); raw text := public._inv_no(coalesce(l.details, '') || ' ' || coalesce(l.ref, ''));
  dig text := regexp_replace(coalesce(l.counterparty, '') || ' ' || coalesce(l.details, ''), '\D+', ' ', 'g'); n int; v_id uuid; g jsonb;
begin
  if l.amount < 0 then
    -- the unpaid invoices with that total: the one whose number is in the details, else the one whose supplier is named
    with c as (select i.id, i.number, o.supplier, public._cui_digits(coalesce(i.supplier_tax_id, o.supplier_tax_id)) as tax
        from public.invoices i join public.purchase_orders o on o.id = i.po_id
        where i.event_id = l.event_id and i.status in ('received', 'confirmed') and coalesce(i.currency, 'EUR') = l.currency and abs(public._inv_gross(i) + l.amount) <= 0.01),
      byn as (select c.id from c where length(public._inv_no(c.number)) >= 3 and strpos(raw, public._inv_no(c.number)) > 0),
      bys as (select c.id from c where (length(public._sup_norm(c.supplier)) >= 3 and strpos(' ' || txt || ' ', ' ' || public._sup_norm(c.supplier) || ' ') > 0)
        or (length(coalesce(c.tax, '')) >= 6 and strpos(' ' || dig || ' ', ' ' || c.tax || ' ') > 0))
    select case when (select count(*) from byn) = 1 then jsonb_build_object('kind', 'invoice', 'id', (select id from byn), 'by', 'number')
                when (select count(*) from bys) = 1 then jsonb_build_object('kind', 'invoice', 'id', (select id from bys), 'by', 'supplier') end into g;
    return g;
  end if;
  -- money in: a trader or a sponsor named in it
  select count(*) into n from (
    select t.id from public.traders t where t.event_id = l.event_id and t.status in ('contracted', 'on_site', 'settled') and length(public._sup_norm(t.name)) >= 3 and strpos(' ' || txt || ' ', ' ' || public._sup_norm(t.name) || ' ') > 0
    union all
    select sp.id from public.sponsors sp where sp.event_id = l.event_id and sp.status = 'signed' and length(public._sup_norm(sp.name)) >= 3 and strpos(' ' || txt || ' ', ' ' || public._sup_norm(sp.name) || ' ') > 0) x;
  if n <> 1 then return null; end if;
  select t.id into v_id from public.traders t where t.event_id = l.event_id and t.status in ('contracted', 'on_site', 'settled') and length(public._sup_norm(t.name)) >= 3 and strpos(' ' || txt || ' ', ' ' || public._sup_norm(t.name) || ' ') > 0;
  if v_id is not null then return jsonb_build_object('kind', 'trader', 'id', v_id, 'by', 'name'); end if;
  select sp.id into v_id from public.sponsors sp where sp.event_id = l.event_id and sp.status = 'signed' and length(public._sup_norm(sp.name)) >= 3 and strpos(' ' || txt || ' ', ' ' || public._sup_norm(sp.name) || ' ') > 0;
  return jsonb_build_object('kind', 'sponsor', 'id', v_id, 'by', 'name');
end $$;

-- a statement's lines, as the browser read them from the bank's CSV: [{date, amount, counterparty, details, ref}], 5.000 at most
create or replace function public.bank_import(p_session text, p_slug text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; imp uuid; r jsonb; k int := 0; nw int := 0; mt int := 0; bad jsonb := '[]'::jsonb; d date; a numeric; cur text; h text;
  l public.bank_lines; g jsonb; x jsonb; paid jsonb := '[]'::jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if s.role not in ('owner', 'finance') then
    perform public._audit_ev(s.name, s.role, 'Încercare extras de cont', e.name, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  if jsonb_typeof(p->'rows') <> 'array' or jsonb_array_length(p->'rows') = 0 or jsonb_array_length(p->'rows') > 5000 then return public._err('bad_input'); end if;
  cur := upper(coalesce(nullif(btrim(p->>'currency'), ''), 'EUR'));
  if cur not in ('EUR', 'RON') then return public._err('bad_input'); end if;
  insert into public.bank_imports(event_id, file, account, currency, by_name) values (e.id, left(p->>'file', 120), left(nullif(btrim(coalesce(p->>'account', '')), ''), 40), cur, split_part(s.name, ' ·', 1))
  returning id into imp;
  for r in select * from jsonb_array_elements(p->'rows') loop
    k := k + 1;
    begin d := (r->>'date')::date; a := round((r->>'amount')::numeric, 2); exception when others then d := null; end;
    if d is null or a is null or a = 0 then bad := bad || jsonb_build_object('row', k, 'error', 'bad_row'); continue; end if;
    h := md5(d::text || '|' || a::text || '|' || coalesce(r->>'counterparty', '') || '|' || coalesce(r->>'details', '') || '|' || coalesce(r->>'ref', ''));
    insert into public.bank_lines(event_id, import_id, booked_on, amount, currency, counterparty, details, ref, hash)
    values (e.id, imp, d, a, cur, nullif(left(btrim(coalesce(r->>'counterparty', '')), 160), ''), nullif(left(btrim(coalesce(r->>'details', '')), 400), ''), nullif(left(btrim(coalesce(r->>'ref', '')), 60), ''), h)
    on conflict (event_id, hash) do nothing returning * into l;
    if l.id is null then continue; end if;
    nw := nw + 1;
    g := public._bank_guess(l);
    if g is not null then
      x := public._bank_apply(l, g->>'kind', (g->>'id')::uuid, s);
      if coalesce((x->>'ok')::boolean, false) then
        mt := mt + 1;
        if (x->>'unconfirmed')::boolean then paid := paid || jsonb_build_object('label', x->>'label'); end if;
      end if;
    end if;
    l := null;
  end loop;
  update public.bank_imports set lines = k, new_lines = nw, matched = mt where id = imp;
  perform public._audit_ev(s.name, s.role, 'Extras de cont importat', e.name || ': ' || coalesce(p->>'file', '') || ' · ' || nw || ' linii noi, ' || mt || ' potrivite', 'allowed', e.id);
  return jsonb_build_object('ok', true, 'lines', k, 'new', nw, 'matched', mt, 'open', nw - mt, 'skipped', bad, 'unconfirmed', paid);
end $$;

-- a person decides a line: what it pays or brings in, or that it is nothing to match (with a note); or puts it back
create or replace function public.bank_line_set(p_session text, p_line bigint, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; l public.bank_lines; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if s.role not in ('owner', 'finance') then return public._err('permission_denied'); end if;
  select * into l from public.bank_lines where id = p_line for update;
  if l.id is null or not public._sees_event(s, l.event_id) then return public._err('not_found'); end if;
  if coalesce(p->>'action', '') = 'ignore' then
    if l.state <> 'open' then return public._err('already_matched'); end if;
    if length(btrim(coalesce(p->>'note', ''))) < 3 then return public._err('bad_input'); end if;
    update public.bank_lines set state = 'ignored', note = left(btrim(p->>'note'), 200), matched_by = split_part(s.name, ' ·', 1), matched_at = now() where id = l.id;
    return jsonb_build_object('ok', true);
  elsif coalesce(p->>'action', '') = 'reopen' then
    if l.state <> 'ignored' then return public._err('already_matched'); end if;
    update public.bank_lines set state = 'open', note = null, matched_by = null, matched_at = null where id = l.id;
    return jsonb_build_object('ok', true);
  end if;
  if l.state <> 'open' then return public._err('already_matched'); end if;
  begin return public._bank_apply(l, p->>'kind', (p->>'id')::uuid, s); exception when invalid_text_representation then return public._err('bad_input'); end;
end $$;

create or replace function public.console_bank(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if s.role not in ('owner', 'finance') then return public._err('permission_denied'); end if;
  return jsonb_build_object('ok', true,
    'imports', (select coalesce(jsonb_agg(jsonb_build_object('file', b.file, 'account', b.account, 'currency', b.currency, 'lines', b.lines, 'new', b.new_lines, 'matched', b.matched,
        'by', b.by_name, 'at', b.at) order by b.at desc), '[]'::jsonb) from (select * from public.bank_imports where event_id = e.id order by at desc limit 12) b),
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'on', l.booked_on, 'amount', l.amount, 'currency', l.currency, 'counterparty', l.counterparty, 'details', l.details,
        'ref', l.ref, 'state', l.state, 'kind', l.match_kind, 'label', l.match_label, 'by', l.matched_by, 'note', l.note,
        'guess', case when l.state = 'open' then public._bank_guess(l) end) order by l.state <> 'open', l.booked_on desc, l.id desc), '[]'::jsonb)
      from (select * from public.bank_lines where event_id = e.id order by state <> 'open', booked_on desc, id desc limit 400) l),
    'open', (select count(*) from public.bank_lines where event_id = e.id and state = 'open'),
    -- what a line can be linked to
    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'supplier', o.supplier, 'number', i.number, 'gross', public._inv_gross(i), 'currency', coalesce(i.currency, 'EUR'),
        'status', i.status, 'due_on', i.due_on) order by i.due_on nulls last), '[]'::jsonb)
      from public.invoices i join public.purchase_orders o on o.id = i.po_id where i.event_id = e.id and i.status in ('received', 'confirmed')),
    'traders', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name), '[]'::jsonb) from public.traders t where t.event_id = e.id and t.status in ('contracted', 'on_site', 'settled')),
    'sponsors', (select coalesce(jsonb_agg(jsonb_build_object('id', sp.id, 'name', sp.name) order by sp.name), '[]'::jsonb) from public.sponsors sp where sp.event_id = e.id and sp.status = 'signed'));
end $$;

-- ---------------------------------------------------------------- the tabs (redefined from 037: the bank for finance and the owner)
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
      union all select 1 from public.teams t where t.event_id = e.id and t.module in ('vendors', 'partners')),
    'bank', s.role in ('owner', 'finance'));
end $$;

-- ---------------------------------------------------------------- rights
revoke execute on function public._xml_leaf(text, text) from public, anon, authenticated;
revoke execute on function public._xml_block(text, text) from public, anon, authenticated;
revoke execute on function public._xml_num(text) from public, anon, authenticated;
revoke execute on function public._xml_date(text) from public, anon, authenticated;
revoke execute on function public._efactura_read(text) from public, anon, authenticated;
revoke execute on function public._capture_new(uuid, uuid, text, text, text, bytea, text, public.staff, bigint, bigint) from public, anon, authenticated;
revoke execute on function public._tg_file(bigint, bigint, jsonb, public.staff) from public, anon, authenticated;
revoke execute on function public.tg_fetch_done(bigint, text, text) from public, anon, authenticated;
grant execute on function public.tg_fetch_done(bigint, text, text) to service_role;
revoke execute on function public._inv_gross(public.invoices) from public, anon, authenticated;
revoke execute on function public._bank_apply(public.bank_lines, text, uuid, public.staff) from public, anon, authenticated;
revoke execute on function public._bank_guess(public.bank_lines) from public, anon, authenticated;
grant execute on function public.capture_add(text, text, jsonb) to anon, authenticated;
grant execute on function public.bank_import(text, text, jsonb) to anon, authenticated;
grant execute on function public.bank_line_set(text, bigint, jsonb) to anon, authenticated;
grant execute on function public.console_bank(text, text) to anon, authenticated;
grant execute on function public.console_modules(text, text) to anon, authenticated;
