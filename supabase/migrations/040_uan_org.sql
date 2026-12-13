-- UAN, the festival's organization (13 Dec 2026): the departments the festival team works in, from Sebastian's list of key
-- roles and teams ("Beach, Please! key roles and teams"), each with its head, its people, its plan, its page and its money.
-- Management general (the general manager: the master schedule and the overall budget), Organizare eveniment (the event
-- organizer: licences, contracts and the safety file), Producție și site (the executive producer and site manager), Line-up,
-- F&B (vendors and bars), Vânzări (the head of sales: tickets and pricing), PR și comunicare (the press and crisis plans),
-- Parteneriate (the sponsor plan), Social media și reclame (the content calendar and media plan) and Operațiuni (security,
-- medical, volunteers, cleaning, accreditation, transport and the authorities: the teams on the ground). The people are
-- invented; the roles, plans and tasks follow the list. Teams gain four modules that only open tools (039): management,
-- organizer, sales, press. _uan_org_seed() is the demo (service role only): it runs after the other seeds and again after a
-- reset; the earlier seeds find the renamed teams (their lookups were widened in place).

alter table public.teams drop constraint if exists teams_module_check;
alter table public.teams add constraint teams_module_check check (module is null or module in ('lineup', 'production', 'vendors', 'partners', 'management', 'organizer', 'sales', 'press'));

-- each department and the tools its work holds (redefined from 039: and the general manager's, the organizer's, sales', the press')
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
    'bank', s.role in ('owner', 'finance'),
    'depts', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'tools', (
        select coalesce(jsonb_agg(x.tool order by x.ord), '[]'::jsonb) from (
          select m.module tool, m.ord from (values ('management', 0), ('organizer', 1), ('lineup', 2), ('production', 3), ('sales', 4), ('press', 5), ('vendors', 6), ('partners', 7)) m(module, ord)
            where exists (select 1 from public.teams t where t.id in (select public._team_tree(d.id)) and t.module = m.module)
          union all select 'crew', 8 where exists (select 1 from public.crew c where c.team_id in (select public._team_tree(d.id)))
          union all select 'access', 9 where (select count(distinct g) from public.teams t, unnest(t.gates) g where t.id in (select public._team_tree(d.id))) > 1) x)) order by d.sort, d.name), '[]'::jsonb)
      from public.teams d where d.event_id = e.id and d.parent_id is null));
end $$;
grant execute on function public.console_modules(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- the demo's helpers (service role only)
-- a team of the edition, found by its name (or one of its earlier names), else made; placed under its parent, in its order
create or replace function public._org_team(p_event uuid, p_name text, p_parent uuid, p_sort int, p_module text default null, p_was text[] default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare tid uuid;
begin
  select id into tid from public.teams where event_id = p_event and (name = p_name or name = any (p_was)) order by name = p_name desc, parent_id is null desc limit 1;
  if tid is null then
    insert into public.teams(event_id, parent_id, name, sort, module) values (p_event, p_parent, p_name, p_sort, p_module) returning id into tid;
  else
    update public.teams set name = p_name, parent_id = p_parent, sort = p_sort, module = coalesce(p_module, module) where id = tid;
  end if;
  return tid;
end $$;
-- a person of the organization, found by name, else made with their PIN (another if it is taken); on the edition
create or replace function public._org_person(p_event uuid, p_name text, p_role text, p_title text, p_pin text, p_reports uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid; v_pin text := p_pin;
begin
  select id into sid from public.staff where name = p_name or name like p_name || ' ·%' order by created_at limit 1;
  if sid is null then
    while exists (select 1 from public.staff st where st.pin = v_pin) loop v_pin := lpad((floor(random() * 900000) + 100000)::int::text, 6, '0'); end loop;
    insert into public.staff(name, role, pin, title, reports_to, invited_by) values (p_name, p_role, v_pin, p_title, p_reports, 'UAN') returning id into sid;
  else
    update public.staff set title = coalesce(p_title, title), reports_to = coalesce(p_reports, reports_to) where id = sid;
    -- the department's demo PIN, when nobody else holds it
    if p_pin is not null and not exists (select 1 from public.staff st where st.pin = p_pin and st.id <> sid) then update public.staff set pin = p_pin where id = sid; end if;
  end if;
  insert into public.event_staff(event_id, staff_id, added_by) values (p_event, sid, 'UAN') on conflict do nothing;
  return sid;
end $$;
create or replace function public._org_member(p_team uuid, p_staff uuid, p_lead boolean)
returns void language sql security definer set search_path = public as $$
  insert into public.team_members(team_id, staff_id, lead) values (p_team, p_staff, p_lead) on conflict (team_id, staff_id) do update set lead = excluded.lead or team_members.lead
$$;
-- a step of a team's plan, once (its id is fixed by its number)
create or replace function public._org_step(p_event uuid, p_n int, p_team uuid, p_title text, p_who uuid, p_due date, p_done boolean, p_by uuid)
returns void language plpgsql security definer set search_path = public as $$
declare w public.staff; b public.staff; e public.events;
begin
  select * into w from public.staff where id = p_who; select * into b from public.staff where id = p_by; select * into e from public.events where id = p_event;
  insert into public.event_steps(id, event_id, title, role, phase, due_on, done, done_by, done_at, assignee, created_by, created_by_id, created_at, team_id)
  values (md5('uan-org-' || p_n)::uuid, p_event, p_title, case when w.role in ('owner', 'manager', 'finance', 'ops', 'gate') then w.role else 'manager' end,
    case when p_due < (e.starts_at at time zone 'Europe/Bucharest')::date then 'pregatire' when p_due <= (coalesce(e.ends_at, e.starts_at) at time zone 'Europe/Bucharest')::date then 'ziua' else 'dupa' end,
    p_due, p_done, case when p_done then w.name end, case when p_done then (p_due::timestamp + interval '15 hours') at time zone 'Europe/Bucharest' end,
    p_who, b.name, b.id, least(now() - interval '1 day', (p_due::timestamp - interval '40 days') at time zone 'Europe/Bucharest'), p_team)
  on conflict (id) do nothing;
end $$;
-- a team's page, once
create or replace function public._org_page(p_event uuid, p_team uuid, p_title text, p_icon text, p_content jsonb, p_by uuid, p_ago int)
returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid; b public.staff;
begin
  select id into pid from public.doc_pages where event_id = p_event and team_id = p_team and title = p_title and archived_at is null;
  if pid is not null then return pid; end if;
  select * into b from public.staff where id = p_by;
  insert into public.doc_pages(event_id, team_id, title, icon, content, version, sort, created_by, created_name, created_at, updated_by, updated_name, updated_at)
  values (p_event, p_team, p_title, p_icon, p_content, 1, 0, b.id, b.name, now() - p_ago * interval '1 day', b.id, b.name, now() - p_ago * interval '1 day') returning id into pid;
  insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, started_at, at, note)
  values (pid, 1, p_title, p_content, b.id, b.name, now() - p_ago * interval '1 day', now() - p_ago * interval '1 day', 'creat');
  return pid;
end $$;
-- a page's blocks from rows of (kind, text): one call per page, ids in order
create or replace function public._org_blocks(p_prefix text, p_rows text[])
returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(case when split_part(r, '|', 1) = 'table'
      then jsonb_build_object('id', p_prefix || i, 't', 'table', 'rows', (select jsonb_agg(to_jsonb(string_to_array(row_, ';'))) from unnest(string_to_array(substr(r, 7), '//')) row_))
      else jsonb_build_object('id', p_prefix || i, 't', split_part(r, '|', 1), 'x', substr(r, length(split_part(r, '|', 1)) + 2)) end order by i), '[]'::jsonb)
  from unnest(p_rows) with ordinality as x(r, i)
$$;

-- ---------------------------------------------------------------- the demo: Beach, Please! 2027's organization
create or replace function public._uan_org_seed()
returns jsonb language plpgsql security definer set search_path = public as $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027');
  man public.staff; fin public.staff; ops public.staff; bia public.staff; vic public.staff; cat public.staff; geo uuid; oan uuid;
  d_gm uuid; d_org uuid; d_prod uuid; d_lu uuid; d_fb uuid; d_sales uuid; d_pr uuid; d_part uuid; d_soc uuid; d_ops uuid;
  t_sec uuid; t_med uuid; t_vol uuid; t_clean uuid; t_acc uuid; t_tr uuid; t_bar uuid; t_vend uuid; old_ptn uuid;
  stef uuid; sor uuid; dia uuid; ral uuid; alx uuid; mara uuid; dan uuid; ali uuid; tud uuid; ili uuid; pet uuid; sim uuid; cos uuid; ios uuid;
  mat uuid; hor uuid; teo uuid; pau uuid; cor uuid; mih uuid;
  r record; k int := 0; n_steps int; n_pages int;
begin
  if bp is null then return jsonb_build_object('ok', false, 'error', 'no_event'); end if;
  select * into man from public.staff where pin = '202601'; select * into fin from public.staff where pin = '202602';
  select * into ops from public.staff where pin = '202604'; select * into bia from public.staff where pin = '202605';
  select * into vic from public.staff where name like 'Victor Enache%' order by created_at limit 1;
  select * into cat from public.staff where name like 'Cătălina Dumitru%' order by created_at limit 1;
  select id into geo from public.staff where name like 'George Neagu%' order by created_at limit 1;
  select id into oan from public.staff where name like 'Oana Florea%' order by created_at limit 1;

  -- ---------------------------------------------------------------- the departments, and the teams under them
  d_gm := public._org_team(bp, 'Management general', null, 0, 'management');
  d_org := public._org_team(bp, 'Organizare eveniment', null, 1, 'organizer');
  d_prod := public._org_team(bp, 'Producție și site', null, 2, 'production', '{Producție}');
  d_lu := public._org_team(bp, 'Line-up', null, 3, 'lineup');
  d_fb := public._org_team(bp, 'F&B', null, 4);
  d_sales := public._org_team(bp, 'Vânzări', null, 5, 'sales');
  d_pr := public._org_team(bp, 'PR și comunicare', null, 6, 'press');
  d_part := public._org_team(bp, 'Parteneriate', null, 7);
  d_soc := public._org_team(bp, 'Social media și reclame', null, 8, null, '{Marketing}');
  d_ops := public._org_team(bp, 'Operațiuni', null, 9);
  t_sec := public._org_team(bp, 'Securitate și acces', d_ops, 0);
  t_med := public._org_team(bp, 'Medical', d_ops, 1);
  t_vol := public._org_team(bp, 'Voluntari', d_ops, 2);
  t_clean := public._org_team(bp, 'Curățenie', d_ops, 3);
  t_acc := public._org_team(bp, 'Acreditare', d_ops, 4);
  t_tr := public._org_team(bp, 'Transport și autorități', d_ops, 5);
  t_bar := public._org_team(bp, 'Baruri', d_fb, 0);
  select id into t_vend from public.teams where event_id = bp and module = 'vendors' limit 1;
  if t_vend is not null then update public.teams set parent_id = d_fb, sort = 1 where id = t_vend; end if;
  -- the sponsors' team is the department itself now
  select id into old_ptn from public.teams where event_id = bp and module = 'partners' and id <> d_part limit 1;
  if old_ptn is not null then
    insert into public.team_members(team_id, staff_id, lead) select d_part, staff_id, false from public.team_members where team_id = old_ptn on conflict do nothing;
    update public.teams set module = null where id = old_ptn;
    delete from public.teams where id = old_ptn;
  end if;
  update public.teams set module = 'partners' where id = d_part;
  -- the general manager leads her own department; marketing and the sponsors' team were hers before
  delete from public.team_members where staff_id = man.id and team_id in (d_soc, d_part);
  -- a department never carries an envelope below it
  update public.teams set budget = null, budget_baseline = null where event_id = bp and parent_id is not null;

  -- ---------------------------------------------------------------- the heads (each department's demo account) and their teams
  update public.staff set title = 'General manager' where id = man.id;
  perform public._org_member(d_gm, man.id, true);
  stef := public._org_person(bp, 'Ștefan Dragomir', 'manager', 'Organizator eveniment', '202608', man.id);
  perform public._org_member(d_org, stef, true);
  if vic.id is not null then perform public._org_person(bp, vic.name, vic.role, 'Producător executiv și manager de site', '202606', man.id); perform public._org_member(d_prod, vic.id, true); end if;
  perform public._org_member(d_lu, bia.id, true);
  if cat.id is not null then perform public._org_person(bp, cat.name, cat.role, 'Manager F&B', '202607', man.id); perform public._org_member(d_fb, cat.id, true); end if;
  sor := public._org_person(bp, 'Sorina Mateescu', 'manager', 'Șefă vânzări', '202609', man.id);
  perform public._org_member(d_sales, sor, true);
  dia := public._org_person(bp, 'Diana Pârvu', 'ops', 'Manager PR și comunicare', '202610', man.id);
  perform public._org_member(d_pr, dia, true);
  ral := public._org_person(bp, 'Raluca Neagoe', 'ops', 'Manager parteneriate', '202611', man.id);
  perform public._org_member(d_part, ral, true);
  alx := public._org_person(bp, 'Alexandru Bucur', 'ops', 'Manager social media și reclame', '202612', man.id);
  perform public._org_member(d_soc, alx, true);
  update public.staff set title = 'Șef operațiuni', reports_to = man.id where id = ops.id;
  perform public._org_member(d_ops, ops.id, true);
  perform public._org_member(t_sec, ops.id, true);
  -- the people in each department
  mara := public._org_person(bp, 'Mara Popovici', 'ops', 'Coordonatoare camera de control', '202613', man.id);
  dan := public._org_person(bp, 'Dan Nistor', 'ops', 'Asistent general manager', '202614', man.id);
  ali := public._org_person(bp, 'Alina Cozma', 'ops', 'Autorizații și relația cu autoritățile', '202615', stef);
  tud := public._org_person(bp, 'Tudor Iacob', 'ops', 'Contracte și juridic', '202616', stef);
  ili := public._org_person(bp, 'Ilinca Rusu', 'ops', 'Arhitectură și design site', '202617', vic.id);
  pet := public._org_person(bp, 'Petru Lazăr', 'ops', 'Coordonator comercianți', '202618', cat.id);
  sim := public._org_person(bp, 'Simona Ene', 'ops', 'Baruri și stocuri', '202619', cat.id);
  cos := public._org_person(bp, 'Cosmin Barbu', 'ops', 'Brățări și puncte de ridicare', '202620', sor);
  ios := public._org_person(bp, 'Ioana Sârbu', 'ops', 'Relații cu clienții și rambursări', '202621', sor);
  mat := public._org_person(bp, 'Matei Grigore', 'ops', 'Acreditări media și presă', '202622', dia);
  hor := public._org_person(bp, 'Horia Stanciu', 'ops', 'Account manager parteneri', '202623', ral);
  teo := public._org_person(bp, 'Teodora Nedelcu', 'ops', 'Content creator', '202624', alx);
  pau := public._org_person(bp, 'Paul Iordache', 'ops', 'Specialist reclame', '202625', alx);
  cor := public._org_person(bp, 'Corina Albu', 'ops', 'Coordonatoare medicală', '202626', ops.id);
  mih := public._org_person(bp, 'Mihnea Stoian', 'ops', 'Transport și relația cu primăria', '202627', ops.id);
  perform public._org_member(d_gm, mara, false); perform public._org_member(d_gm, dan, false);
  perform public._org_member(d_org, ali, false); perform public._org_member(d_org, tud, false);
  perform public._org_member(d_prod, ili, false);
  if t_vend is not null then perform public._org_member(t_vend, pet, true); end if; perform public._org_member(d_fb, pet, false);
  perform public._org_member(t_bar, sim, false); perform public._org_member(d_fb, sim, false);
  perform public._org_member(d_sales, cos, false); perform public._org_member(d_sales, ios, false);
  perform public._org_member(d_pr, mat, false);
  perform public._org_member(d_part, hor, false);
  perform public._org_member(d_soc, teo, false); perform public._org_member(d_soc, pau, false);
  perform public._org_member(t_med, cor, true); perform public._org_member(t_tr, mih, true);
  update public.staff set reports_to = ops.id where id in (oan, bia.id) and reports_to is null;

  -- ---------------------------------------------------------------- the money: each department's lines and envelope
  if exists (select 1 from public.budget_lines where event_id = bp) then
    update public.budget_lines set team_id = t_med where event_id = bp and name = 'Medical și ambulanță';
    -- marketing's posters: the press part goes to PR
    if exists (select 1 from public.budget_lines where event_id = bp and name = 'Afișaj și presă') then
      update public.budget_lines set name = 'Afișaj outdoor', amount = amount - 120000, baseline = baseline - 120000 where event_id = bp and name = 'Afișaj și presă';
      update public.teams set budget = budget - 120000, budget_baseline = budget_baseline - 120000 where id = d_soc and budget is not null;
    end if;
    for r in select * from (values (d_pr, 'Relații cu presa', 120000), (d_pr, 'Biroul de presă pe site', 40000), (d_gm, 'Camera de control și coordonare', 120000),
        (d_org, 'Teren și taxe locale', 420000), (d_org, 'Autorizații, avize și asigurări', 180000), (d_sales, 'Brățări RFID și cashless', 310000),
        (d_sales, 'Puncte de ridicare și relații cu clienții', 70000), (d_part, 'Activări și ospitalitate parteneri', 90000),
        (t_tr, 'Transport festivalieri și navete', 90000)) as x(team, nm, amt) loop
      if not exists (select 1 from public.budget_lines where event_id = bp and name = r.nm) then
        k := k + 1;
        insert into public.budget_lines(event_id, team_id, name, amount, baseline, sort, created_by, created_at)
        values (bp, r.team, r.nm, r.amt, r.amt, 100 + k, fin.id, now() - interval '60 days');
      end if;
    end loop;
    -- moves keep their departments (a team that moved under another department answers for it)
    update public.budget_moves set from_team = public._dept_of(from_team) where event_id = bp and from_team is not null and public._dept_of(from_team) <> from_team;
    update public.budget_moves set to_team = public._dept_of(to_team) where event_id = bp and to_team is not null and public._dept_of(to_team) <> to_team;
    update public.staff_requests set title = replace(title, '· Securitate și acces', '· Operațiuni') where event_id = bp and action->>'type' = 'budget_move';
    -- the envelope of a department that has none yet: its lines and a reserve (the general manager's, operations'); a department
    -- that already has one keeps it (moves made since are in it)
    update public.teams t set budget = public._dept_lines_sum(t.id) + case t.id when d_gm then 200000 when d_prod then 70000 when d_ops then 50000 else 0 end,
        budget_baseline = public._dept_lines_sum(t.id) + case t.id when d_gm then 200000 when d_prod then 70000 when d_ops then 50000 else 0 end
    where t.event_id = bp and t.parent_id is null and t.budget is null;
    update public.budget_plans set total = (select sum(budget_baseline) from public.teams where event_id = bp and parent_id is null and budget_baseline is not null) where event_id = bp;
  end if;

  -- ---------------------------------------------------------------- the sponsors: kept by partnerships; their digital promises by social media, the passes by sales
  update public.sponsors set owner = ral where event_id = bp and (owner is null or owner = man.id);
  update public.sponsor_items i set owner = case i.kind when 'digital' then alx when 'tickets' then sor else ral end,
      team_id = case i.kind when 'digital' then d_soc when 'tickets' then d_sales else coalesce(i.team_id, d_part) end
  from public.sponsors sp where sp.id = i.sponsor_id and sp.event_id = bp and (i.owner is null or i.owner = man.id);

  -- ---------------------------------------------------------------- the edition's steps that belong to a department now
  update public.event_steps set team_id = d_sales, assignee = cos where event_id = bp and title = 'Brățări RFID: oferta finală';
  update public.event_steps set team_id = d_org, assignee = stef where event_id = bp and title = 'Contract cu firma de pază pentru 2027';
  update public.event_steps set team_id = d_org, assignee = ali where event_id = bp and title = 'Avizul ISU pentru planul de evacuare';
  update public.event_steps set team_id = d_sales, assignee = sor where event_id = bp and title = 'Raportul de vânzări pentru T1';

  -- ---------------------------------------------------------------- each department's plan, in the order of its work
  for r in select * from (values
      -- the general manager: the master schedule and the overall budget
      (1, d_gm, 'Termenele și bugetul fiecărui departament stabilite', man.id, date '2026-10-29', true),
      (2, d_gm, 'Programul general al ediției, săptămână cu săptămână', man.id, date '2027-01-10', false),
      (3, d_gm, 'Ședința săptămânală de progres cu șefii de departamente', dan, date '2026-12-16', false),
      (4, d_gm, 'Echipa camerei de control, pe ture', mara, date '2027-06-01', false),
      (5, d_gm, 'Briefingul zilnic în camera de control', mara, date '2027-07-07', false),
      (6, d_gm, 'Debrieful cu toate departamentele', man.id, date '2027-07-20', false),
      (7, d_gm, 'Costurile reconciliate și lecțiile scrise', dan, date '2027-09-15', false),
      -- the event organizer: licences, contracts and the safety file
      (10, d_org, 'Contractul pentru teren semnat pentru 2027', stef, date '2026-10-20', true),
      (11, d_org, 'Datele ediției confirmate cu primăria Costinești', ali, date '2026-11-05', true),
      (12, d_org, 'Contractele principale semnate: scenă, sunet, pază', tud, date '2027-01-15', false),
      (13, d_org, 'Dosarul de autorizații depus la primărie', ali, date '2027-03-01', false),
      (14, d_org, 'Autorizația de funcționare de la primărie', ali, date '2027-05-15', false),
      (15, d_org, 'Protocolul de siguranță semnat cu Jandarmeria, Poliția și ISU', stef, date '2027-06-15', false),
      (16, d_org, 'Răspunsurile la inspecții și amenzile închise', tud, date '2027-08-15', false),
      (17, d_org, 'Terenul predat primăriei', stef, date '2027-07-25', false),
      -- the executive producer and site manager: the site plan, the production schedule, build and break
      (20, d_prod, 'Planul scenelor, al curentului, apei și pavajului', ili, date '2027-01-31', false),
      (21, d_prod, 'Avizele de siguranță pentru structuri, semnate', vic.id, date '2027-07-05', false),
      (22, d_prod, 'Demontarea și curățenia site-ului', geo, date '2027-07-16', false),
      (23, d_prod, 'Inspecția de după eveniment trecută', vic.id, date '2027-07-22', false),
      -- F&B: the vendor and bar plan
      (30, d_fb, 'Comercianții și barurile partenerilor aleși', pet, date '2027-01-31', false),
      (31, d_fb, 'Meniurile, stocurile și depozitarea, pe zile', sim, date '2027-05-01', false),
      (32, d_fb, 'Avizele sanitare verificate pentru toți comercianții', pet, date '2027-06-15', false),
      (33, d_fb, 'Plata cu cardul și cashless funcțională la toate barurile', sim, date '2027-07-06', false),
      (34, d_fb, 'Instruirea barmanilor: verificarea vârstei', sim, date '2027-07-05', false),
      (35, d_fb, 'Conturile comercianților închise și decontate', cat.id, date '2027-07-31', false),
      -- sales: the ticketing and pricing plan
      (40, d_sales, 'Etapele de preț și datele de vânzare pentru 2027', sor, date '2026-10-01', true),
      (41, d_sales, 'Campania de Crăciun: abonamente cadou', sor, date '2026-12-20', false),
      (42, d_sales, 'Punctele de ridicare a brățărilor, pe zile și ore', cos, date '2027-06-01', false),
      (43, d_sales, 'Prima etapă pentru 2028 în vânzare în timpul festivalului', sor, date '2027-07-09', false),
      (44, d_sales, 'Rambursările cashless procesate', ios, date '2027-07-31', false),
      -- PR and communication: the press plan and the crisis plan
      (50, d_pr, 'Calendarul anunțurilor: line-up, program, harta', dia, date '2027-01-10', false),
      (51, d_pr, 'Acreditările media deschise', mat, date '2027-05-01', false),
      (52, d_pr, 'Declarațiile pregătite pentru incidente (planul de criză)', dia, date '2027-06-01', false),
      (53, d_pr, 'Acreditările media aprobate', mat, date '2027-06-25', false),
      (54, d_pr, 'Biroul de presă deschis pe site, în fiecare zi', mat, date '2027-07-07', false),
      (55, d_pr, 'Comunicatul final cu cifrele ediției', dia, date '2027-07-14', false),
      -- brand partnerships: the sponsor plan
      (60, d_part, 'Contractul cu Pixel Moda semnat', ral, date '2027-01-31', false),
      (61, d_part, 'Activările partenerilor, stabilite cu managerul de site', hor, date '2027-04-15', false),
      (62, d_part, 'Programul partenerilor pe site', hor, date '2027-07-01', false),
      (63, d_part, 'Raportul de rezultate pentru fiecare partener', ral, date '2027-08-15', false),
      -- social media and ads: the content calendar and the media plan
      (70, d_soc, 'Anunțurile de line-up programate: trei valuri', teo, date '2026-12-20', false),
      (71, d_soc, 'Reclamele pentru bilete în România și în străinătate', pau, date '2027-01-15', false),
      (72, d_soc, 'Șabloanele pentru anunțurile live și de siguranță', teo, date '2027-06-01', false),
      (73, d_soc, 'Recapul ediției publicat', alx, date '2027-07-20', false),
      (74, d_soc, 'Cheltuiala pe reclame comparată cu vânzările', pau, date '2027-07-31', false),
      -- operations: what the teams on the ground need
      (80, t_vol, 'Instruirea voluntarilor, pe tipuri de post', bia.id, date '2027-06-15', false),
      (81, t_vol, 'Umbră, apă și mâncare pentru voluntari, pe ture', bia.id, date '2027-07-01', false),
      (82, t_sec, 'Planul site-ului cu ieșirile, trimis firmei de pază', ops.id, date '2027-06-01', false),
      (83, t_sec, 'Legătura radio cu Poliția și Jandarmeria', ops.id, date '2027-07-01', false),
      (84, t_med, 'Punctele de apă și umbră pe harta site-ului', cor, date '2027-06-15', false),
      (85, t_med, 'Rutele ambulanțelor și legătura cu spitalele', cor, date '2027-06-15', false),
      (86, t_tr, 'Planurile pentru deșeuri și zgomot depuse la primărie', mih, date '2027-04-01', false),
      (87, t_tr, 'Planul comun cu autoritățile, trimis din timp', mih, date '2027-05-01', false),
      (88, t_tr, 'Prognoza pe ore pentru trenurile de noapte și autobuze', mih, date '2027-06-01', false)) as x(n, team, title, who, due, done) loop
    perform public._org_step(bp, r.n, r.team, r.title, r.who, r.due, r.done, man.id);
  end loop;

  -- ---------------------------------------------------------------- each department's page: its plan, when it is done, what it needs
  perform public._org_page(bp, d_gm, 'Calendarul general și bugetul', 'calendar', public._org_blocks('gm', array[
    'callout|<b>Planul nostru:</b> calendarul general al ediției și bugetul de ansamblu.',
    'h2|Gata când',
    'p|Fiecare departament și-a dat raportul, costurile sunt reconciliate, iar lecțiile ediției sunt scrise.',
    'h2|Ce facem, pe faze',
    'ol|Stabilim termenele și bugetul fiecărui departament.',
    'ol|Ținem ședința săptămânală de progres cu șefii de departamente.',
    'ol|Formăm echipa camerei de control.',
    'ol|În festival: briefing zilnic în camera de control.',
    'ol|După festival: debrieful cu toate departamentele.',
    'h2|Ședința săptămânală',
    'p|Miercurea, la 10:00. Fiecare șef spune ce a terminat, ce e întârziat și de ce are nevoie de la alt departament.']), man.id, 40);
  perform public._org_page(bp, d_org, 'Autorizații, contracte și dosarul de siguranță', 'shield', public._org_blocks('or', array[
    'callout|<b>Planul nostru:</b> licențele, contractele principale și dosarul de siguranță al evenimentului.',
    'h2|Gata când',
    'p|Autorizațiile sunt închise, amenzile plătite, iar terenul e predat primăriei.',
    'h2|Autorizații',
    'table|Ce;Cine o dă;Termen;Stare//Contractul pentru teren;Primăria Costinești;20 oct. 2026;semnat//Avizul de securitate la incendiu;ISU Dobrogea;15 apr. 2027;în lucru//Autorizația de funcționare;Primăria Costinești;15 mai 2027;de depus//Protocolul de siguranță;Jandarmeria, Poliția, ISU;15 iun. 2027;de semnat',
    'h2|Ce cer autoritățile',
    'ul|Planurile trimise din timp și un comandament comun pe site.',
    'ul|Rapoarte rapide de incident, din camera de control.']), stef, 50);
  perform public._org_page(bp, d_prod, 'Planul site-ului: construcție și demontare', 'map', public._org_blocks('pr', array[
    'callout|<b>Planul nostru:</b> planul site-ului, programul de producție și planul de montaj și demontaj.',
    'h2|Gata când',
    'p|Site-ul trece inspecția de după eveniment.',
    'h2|Ce facem, pe faze',
    'ol|Planificăm scenele, curentul, apa și pavajul.',
    'ol|Angajăm contractorii.',
    'ol|Conducem montajul și obținem avizele de siguranță.',
    'ol|Conducem site-ul în festival.',
    'ol|Demontăm și curățăm.']), vic.id, 45);
  perform public._org_page(bp, d_fb, 'Planul F&B: comercianți și baruri', 'truck', public._org_blocks('fb', array[
    'callout|<b>Planul nostru:</b> comercianții și barurile, meniurile, stocurile și depozitarea.',
    'h2|Gata când',
    'p|Comercianții sunt decontați și nu mai e deschisă nicio inspecție.',
    'h2|Ce facem, pe faze',
    'ol|Alegem comercianții și barurile partenerilor.',
    'ol|Planificăm meniurile, stocurile și depozitarea.',
    'ol|Verificăm avizele sanitare.',
    'ol|Instruim barmanii pentru verificarea vârstei.',
    'ol|Închidem conturile comercianților.',
    'h2|Ce cer cei 1.600 de oameni de la baruri și standuri',
    'ul|Stoc la timp, sisteme de plată care merg, igienă în regulă.']), cat.id, 35);
  perform public._org_page(bp, d_sales, 'Bilete și prețuri: planul de vânzări', 'ticket', public._org_blocks('sa', array[
    'callout|<b>Planul nostru:</b> etapele de preț, datele de vânzare, porțile și ridicarea brățărilor.',
    'h2|Gata când',
    'p|Rambursările sunt făcute, iar prima etapă de anul viitor e vândută.',
    'h2|Ce facem, pe faze',
    'ol|Stabilim etapele de preț și datele de vânzare.',
    'ol|Lansăm vânzarea timpurie în timpul festivalului.',
    'ol|Ținem campaniile de vânzare.',
    'ol|Organizăm porțile și ridicarea brățărilor.',
    'ol|Procesăm rambursările cashless.']), sor, 70);
  perform public._org_page(bp, d_pr, 'Planul de presă și planul de criză', 'megaphone', public._org_blocks('pc', array[
    'callout|<b>Planul nostru:</b> anunțurile, presa și ce spunem când se întâmplă ceva.',
    'h2|Gata când',
    'p|Comunicatul cu rezultatele e publicat, iar cererile presei sunt închise.',
    'h2|Declarații pregătite',
    'table|Situația;Cine aprobă;Prima declarație în//Vreme care oprește programul;General manager;15 minute//Incident medical grav;Organizator și coordonatoarea medicală;30 de minute//Aglomerație la porți;Șeful operațiunilor;15 minute',
    'h2|Acreditările media',
    'p|Cererile se primesc până pe 1 iunie; răspundem până pe 25 iunie.']), dia, 30);
  perform public._org_page(bp, d_part, 'Planul partenerilor', 'star', public._org_blocks('pa', array[
    'callout|<b>Planul nostru:</b> vânzarea și semnarea parteneriatelor, activările și raportul pentru fiecare partener.',
    'h2|Gata când',
    'p|Fiecare partener are raportul de rezultate, iar reînnoirile sunt în discuție.',
    'h2|Ce facem, pe faze',
    'ol|Vindem și semnăm parteneriatele.',
    'ol|Stabilim activările cu managerul de site.',
    'ol|Găzduim partenerii în festival.',
    'ol|Trimitem fiecăruia raportul de rezultate.']), ral, 30);
  perform public._org_page(bp, d_soc, 'Calendarul de conținut și planul media', 'calendar', public._org_blocks('so', array[
    'callout|<b>Planul nostru:</b> calendarul de conținut și planul de reclame.',
    'h2|Gata când',
    'p|Recapul e publicat, iar cheltuiala pe reclame e comparată cu vânzările.',
    'h2|Calendarul',
    'table|Când;Ce;Unde//20 dec. 2026;Primul val de line-up;Instagram, TikTok, Facebook//15 ian. 2027;Reclamele de iarnă pentru bilete, România și străinătate;Meta, Google//martie 2027;Al doilea val de line-up;toate rețelele//7–11 iul. 2027;Actualizări live și anunțuri de siguranță;Instagram, ecranele de pe site']), alx, 25);
  perform public._org_page(bp, d_ops, 'Ce le trebuie echipelor de pe teren', 'people', public._org_blocks('op', array[
    'callout|<b>Operațiunile:</b> paza, echipa medicală, voluntarii, curățenia, acreditarea, transportul și legătura cu autoritățile.',
    'table|Echipa;Ce face;De ce are nevoie//Voluntari (peste 2.000);Puncte de informare, acces, îndrumare;Instruire, ture clare, umbră, apă și mâncare//Pază (800 de agenți) și CCTV;Controlul accesului și siguranța mulțimii;Planul site-ului cu ieșirile, radio cu Poliția, oameni destui la vârf//Medical (150 de oameni, 4 puncte);Căldură, răni și alte cazuri;Puncte de umbră și apă, rute pentru ambulanțe, legătura cu spitalele//Jandarmerie, Poliție, ISU;Ordine publică și urgențe;Planuri trimise din timp, comandament comun, rapoarte rapide//Inspectori sanitari și de mediu;Igienă și curățenia de după;Actele comercianților, contracte de deșeuri care țin și după festival//CFR și autobuze;Trenuri de noapte, autobuze, navete;Prognoză pe ore, capacitate noaptea târziu, așteptare la umbră//Primăria și hotelurile;Cazare și localitate;Datele din timp, planuri pentru deșeuri și zgomot']), ops.id, 20);

  select count(*) into n_steps from public.event_steps where event_id = bp and id in (select md5('uan-org-' || g)::uuid from generate_series(1, 99) g);
  select count(*) into n_pages from public.doc_pages where event_id = bp and team_id in (d_gm, d_org, d_prod, d_fb, d_sales, d_pr, d_part, d_soc, d_ops) and archived_at is null;
  return jsonb_build_object('ok', true, 'departments', (select count(*) from public.teams where event_id = bp and parent_id is null), 'steps', n_steps, 'pages', n_pages,
    'people', (select count(*) from public.event_staff where event_id = bp));
end $$;
revoke execute on function public._org_team(uuid, text, uuid, int, text, text[]) from public, anon, authenticated;
revoke execute on function public._org_person(uuid, text, text, text, text, uuid) from public, anon, authenticated;
revoke execute on function public._org_member(uuid, uuid, boolean) from public, anon, authenticated;
revoke execute on function public._org_step(uuid, int, uuid, text, uuid, date, boolean, uuid) from public, anon, authenticated;
revoke execute on function public._org_page(uuid, uuid, text, text, jsonb, uuid, int) from public, anon, authenticated;
revoke execute on function public._org_blocks(text, text[]) from public, anon, authenticated;
revoke execute on function public._uan_org_seed() from public, anon, authenticated;
