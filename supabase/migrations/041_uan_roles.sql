-- 041: UAN around each person's role (13 Dec 2026, Sebastian: "role-based screens and access, the plans and documents that make
-- sense for each role, a login with the demo person selector from each team, an organigram with search, who reports to whom,
-- contact and a direct message through Telegram").
--   * uan_demo_people / uan_demo_login: while settings.uan_demo_login = 'on' (set by demo-start.sql and dev-server --demo), the
--     sign-in screen lists the festival's people by department and signs one in with a tap. Never the owner (PIN only).
--   * uan_directory: the people of an edition with their departments and teams, who they report to, their work contact and
--     whether they can be reached on Telegram.
--   * tg_message: a short message to a colleague's Telegram, through the bot, signed with the sender's name.
--   * console_desk: the person's departments, with their money, their next steps and their pages.
--   * console_modules (redefined from 040): also `mine` (the person's departments) and `focus` (the edition's tabs their work
--     needs; null = all). The screens follow it; the database still decides every action.
--   * _uan_contacts_seed: work emails for the demo's people (an invented domain).

-- ---------------------------------------------------------------- a department's tools (as console_modules.depts in 040)
create or replace function public._dept_tools(p_dept uuid)
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(x.tool order by x.ord), '{}') from (
    select m.module tool, m.ord from (values ('management', 0), ('organizer', 1), ('lineup', 2), ('production', 3), ('sales', 4), ('press', 5), ('vendors', 6), ('partners', 7)) m(module, ord)
      where exists (select 1 from public.teams t where t.id in (select public._team_tree(p_dept)) and t.module = m.module)
    union all select 'crew', 8 where exists (select 1 from public.crew c where c.team_id in (select public._team_tree(p_dept)))
    union all select 'access', 9 where (select count(distinct g) from public.teams t, unnest(t.gates) g where t.id in (select public._team_tree(p_dept))) > 1) x
$$;

-- the departments of an edition someone works in (any team of the branch)
create or replace function public._my_depts(s public.staff, p_event uuid)
returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(d.id order by d.sort, d.name), '{}') from public.teams d
  where d.event_id = p_event and d.parent_id is null
    and exists (select 1 from public.team_members m where m.staff_id = s.id and m.team_id in (select public._team_tree(d.id)))
$$;

create or replace function public.console_modules(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; mine uuid[]; tools text[] := '{}'; f text[]; d uuid; head boolean := false;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  mine := public._my_depts(s, e.id);
  foreach d in array mine loop
    tools := tools || public._dept_tools(d);
    head := head or public._dept_head(s, d);
  end loop;
  -- the tabs a person's work needs: the owner, the general management and anyone without a department see them all
  if s.role = 'owner' or s.role = 'gate' or 'management' = any (tools) or (cardinality(mine) = 0 and s.role <> 'finance') then f := null;
  elsif cardinality(mine) = 0 then f := array['prezentare', 'departamente', 'plan', 'bani', 'documente', 'bilete'];
  else
    f := array['prezentare', 'departamente', 'plan', 'documente'];
    if head or public._bud_all(s, e.id) then f := f || array['bani']; end if;
    if 'organizer' = any (tools) then f := f || array['acces', 'control', 'detalii']; end if;
    if 'production' = any (tools) then f := f || array['acces', 'control']; end if;
    if 'access' = any (tools) then f := f || array['acces', 'control', 'echipa']; end if;
    if 'crew' = any (tools) and head then f := f || array['echipa']; end if;
    if 'sales' = any (tools) then f := f || array['bilete']; end if;
    if exists (select 1 from public.brand_admins a where a.staff_id = s.id) then f := f || array['acces']; end if;
  end if;
  return jsonb_build_object('ok', true,
    'budget', public._bud_reads(s, e.id),
    'budget_orders', public._bud_all(s, e.id) or exists (select 1 from public.budget_lines l where l.event_id = e.id and public._bud_line_sees(s, l)),
    'crew', public._runs_event(s, e.id) or exists (select 1 from public.teams t where t.event_id = e.id and public._leads_team(s, t.id)),
    'lineup', public._lineup_edits(s, e.id) or public._lineup_fees(s, e.id),
    'production', public._prod_sees(s, e.id),
    'partners', s.role <> 'gate' and exists (select 1 from public.pitches p where p.event_id = e.id union all select 1 from public.sponsors sp where sp.event_id = e.id
      union all select 1 from public.teams t where t.event_id = e.id and t.module in ('vendors', 'partners')),
    'bank', s.role in ('owner', 'finance'),
    'mine', to_jsonb(mine),
    'focus', case when f is null then null else (select to_jsonb(array_agg(distinct x)) from unnest(f) x) end,
    'depts', (select coalesce(jsonb_agg(jsonb_build_object('id', d2.id, 'name', d2.name, 'tools', to_jsonb(public._dept_tools(d2.id))) order by d2.sort, d2.name), '[]'::jsonb)
      from public.teams d2 where d2.event_id = e.id and d2.parent_id is null));
end $$;
grant execute on function public.console_modules(text, text) to anon, authenticated;

-- ---------------------------------------------------------------- the demo's sign-in: choose a person of a team
create or replace function public._uan_demo_edition()
returns uuid language sql stable security definer set search_path = public as $$
  select ev.id from public.events ev
  where not ev.draft and coalesce(ev.ends_at, ev.starts_at) > now() and exists (select 1 from public.teams t where t.event_id = ev.id and t.parent_id is null)
  order by (select count(*) from public.teams t where t.event_id = ev.id) desc, ev.starts_at limit 1
$$;

create or replace function public.uan_demo_people()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e public.events;
begin
  if coalesce((select value from public.settings where key = 'uan_demo_login'), 'off') <> 'on' then return jsonb_build_object('ok', true, 'on', false); end if;
  select * into e from public.events where id = public._uan_demo_edition();
  if not found then return jsonb_build_object('ok', true, 'on', false); end if;
  return jsonb_build_object('ok', true, 'on', true,
    'event', jsonb_build_object('slug', e.slug, 'name', e.name, 'accent', e.accent, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'venue', e.venue),
    'groups', (select coalesce(jsonb_agg(g order by g->>'sort'), '[]'::jsonb) from (
      select jsonb_build_object('id', d.id, 'name', d.name, 'sort', lpad(d.sort::text, 4, '0'), 'people', (
        select coalesce(jsonb_agg(p order by (p->>'head')::boolean desc, p->>'tsort', p->>'name'), '[]'::jsonb) from (
          select distinct on (st.id) jsonb_build_object('id', st.id, 'name', split_part(st.name, ' ·', 1), 'title', st.title, 'role', st.role,
              'head', exists (select 1 from public.team_members h where h.team_id = d.id and h.staff_id = st.id and h.lead),
              'team', case when t.id <> d.id then t.name end, 'tsort', lpad(case when t.id = d.id then 0 else t.sort + 1 end::text, 4, '0')) p
          from public.team_members m join public.teams t on t.id = m.team_id join public.staff st on st.id = m.staff_id
          where m.team_id in (select public._team_tree(d.id)) and st.active and st.role <> 'owner'
          order by st.id, (t.id = d.id) desc, m.lead desc) q)) g
      from public.teams d where d.event_id = e.id and d.parent_id is null
      union all
      select jsonb_build_object('id', null, 'name', null, 'sort', '9999', 'people', (
        select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', split_part(st.name, ' ·', 1), 'title', st.title, 'role', st.role, 'head', false) order by st.role, st.name), '[]'::jsonb)
        from public.staff st where st.active and st.role <> 'owner'
          and (st.role = 'finance' or exists (select 1 from public.event_staff es where es.event_id = e.id and es.staff_id = st.id))
          and not exists (select 1 from public.team_members m join public.teams t on t.id = m.team_id where t.event_id = e.id and m.staff_id = st.id)))) x(g)
      where jsonb_array_length(g->'people') > 0));
end $$;

create or replace function public.uan_demo_login(p_staff uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare s public.staff; tok text; hrs int;
begin
  if coalesce((select value from public.settings where key = 'uan_demo_login'), 'off') <> 'on' then return public._err('not_found'); end if;
  select * into s from public.staff where id = p_staff and active and role <> 'owner';
  if not found then return public._err('not_found'); end if;
  hrs := case when s.role = 'finance' then 8 else 12 end;
  tok := encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.staff_sessions(token, staff_id, expires_at) values (tok, s.id, now() + make_interval(hours => hrs));
  perform public._audit_ev(s.name, s.role, 'Autentificare în consolă', 'cont demo, sesiune de ' || hrs || ' ore', 'allowed', null, 'ecran');
  return jsonb_build_object('ok', true, 'session', tok, 'name', s.name, 'role', s.role, 'expires_at', now() + make_interval(hours => hrs));
end $$;

-- ---------------------------------------------------------------- the directory: who is who on an edition, and how to reach them
create or replace function public._dir_people(p_event uuid)
returns setof public.staff language sql stable security definer set search_path = public as $$
  select st.* from public.staff st where st.active and (st.role in ('owner', 'finance')
    or exists (select 1 from public.event_staff es where es.event_id = p_event and es.staff_id = st.id)
    or exists (select 1 from public.team_members m join public.teams t on t.id = m.team_id where t.event_id = p_event and m.staff_id = st.id))
$$;

create or replace function public.uan_directory(p_session text, p_slug text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if p_slug is not null and p_slug <> '' then
    select * into e from public.events where slug = p_slug;
    if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  else
    select * into e from public.events ev where public._sees_event(s, ev.id) and not ev.draft and coalesce(ev.ends_at, ev.starts_at) > now() - interval '2 days'
    order by exists (select 1 from public.teams t where t.event_id = ev.id) desc, ev.starts_at limit 1;
  end if;
  return jsonb_build_object('ok', true, 'me', s.id,
    'editions', (select coalesce(jsonb_agg(jsonb_build_object('slug', ev.slug, 'name', ev.name, 'accent', ev.accent) order by ev.starts_at), '[]'::jsonb)
      from public.events ev where public._sees_event(s, ev.id) and not ev.draft and coalesce(ev.ends_at, ev.starts_at) > now() - interval '2 days'),
    'event', case when e.id is not null then jsonb_build_object('slug', e.slug, 'name', e.name, 'accent', e.accent) end,
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'parent', t.parent_id, 'sort', t.sort, 'module', t.module,
        'members', (select coalesce(jsonb_agg(jsonb_build_object('id', m.staff_id, 'lead', m.lead)), '[]'::jsonb) from public.team_members m join public.staff st on st.id = m.staff_id where m.team_id = t.id and st.active))
        order by t.sort, t.name), '[]'::jsonb) from public.teams t where t.event_id = e.id),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', split_part(st.name, ' ·', 1), 'title', st.title, 'role', st.role, 'kind', st.kind,
        'company', st.company, 'email', st.email, 'phone', st.phone, 'reports_to', st.reports_to, 'languages', st.languages,
        'telegram', (select jsonb_build_object('linked', true, 'username', l.username) from public.telegram_links l where l.staff_id = st.id)) order by st.name), '[]'::jsonb)
      from public._dir_people(e.id) st));
end $$;

-- ---------------------------------------------------------------- a message to a colleague's Telegram
create or replace function public.tg_message(p_session text, p_to uuid, p_text text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; t public.staff; l public.telegram_links; mine public.telegram_links; txt text := trim(coalesce(p_text, '')); n int; b jsonb;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if length(txt) < 1 or length(txt) > 1000 then return public._err('bad_request'); end if;
  select * into t from public.staff where id = p_to and active;
  if not found or t.id = s.id then return public._err('not_found'); end if;
  -- only someone the sender works with: on an edition they both see
  if not (s.role in ('owner', 'finance') or t.role in ('owner', 'finance') or exists (select 1 from public.events ev where public._sees_event(s, ev.id)
      and t.id in (select x.id from public._dir_people(ev.id) x))) then return public._err('not_found'); end if;
  select * into l from public.telegram_links where staff_id = t.id;
  if not found then return public._err('no_telegram'); end if;
  select count(*) into n from public.telegram_outbox where kind = 'dm' and ref like s.id::text || ':%' and created_at > now() - interval '1 hour';
  if n >= 30 then return public._err('rate_limited'); end if;
  select * into mine from public.telegram_links where staff_id = s.id;
  b := case when mine.username is not null then jsonb_build_array(jsonb_build_array(jsonb_build_object('text', 'Răspunde pe Telegram', 'url', 'https://t.me/' || mine.username))) end;
  insert into public.telegram_outbox(chat_id, text, buttons, kind, ref)
  values (l.chat_id, '✉️ <b>' || public._tg_esc(split_part(s.name, ' ·', 1)) || '</b>' || coalesce(' · ' || public._tg_esc(s.title), '') || E'\n\n' || public._tg_esc(txt), b, 'dm', s.id::text || ':' || t.id::text);
  perform public._audit_ev(s.name, s.role, 'Mesaj pe Telegram', 'către ' || split_part(t.name, ' ·', 1), 'allowed', null, 'ecran');
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- the person's desk: their departments, money, next steps and pages
create or replace function public.console_desk(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; today date := (now() at time zone 'Europe/Bucharest')::date;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  return jsonb_build_object('ok', true, 'me', jsonb_build_object('id', s.id, 'title', s.title, 'role', s.role),
    'depts', (select coalesce(jsonb_agg(x order by x->>'starts_at', x->>'sort'), '[]'::jsonb) from (
      select jsonb_build_object('id', d.id, 'name', d.name, 'sort', lpad(d.sort::text, 4, '0'), 'starts_at', e.starts_at,
        'event', jsonb_build_object('slug', e.slug, 'name', e.name, 'accent', e.accent, 'starts_at', e.starts_at),
        'head', public._dept_head(s, d.id),
        'heads', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', split_part(st.name, ' ·', 1))), '[]'::jsonb)
          from public.team_members m join public.staff st on st.id = m.staff_id where m.team_id = d.id and m.lead and st.active),
        'team', (select t.name from public.team_members m join public.teams t on t.id = m.team_id
          where m.staff_id = s.id and t.id in (select public._team_tree(d.id)) and t.id <> d.id order by m.lead desc, t.sort limit 1),
        'tools', to_jsonb(public._dept_tools(d.id)),
        'money', case when public._bud_reads(s, e.id) then public._dept_json(s, d) end,
        'open', (select count(*) from public.event_steps c where c.team_id in (select public._team_tree(d.id)) and not c.done),
        'late', (select count(*) from public.event_steps c where c.team_id in (select public._team_tree(d.id)) and not c.done and c.due_on < today),
        'next', (select coalesce(jsonb_agg(jsonb_build_object('key', 'c-' || c.id, 'title', c.title, 'due_on', c.due_on, 'who', split_part(w.name, ' ·', 1), 'mine', c.assignee = s.id) order by c.due_on nulls last), '[]'::jsonb)
          from (select * from public.event_steps c where c.team_id in (select public._team_tree(d.id)) and not c.done order by c.due_on nulls last limit 4) c
          left join public.staff w on w.id = c.assignee),
        'pages', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'icon', p.icon, 'kind', p.kind, 'team', t.name,
            'updated_at', p.updated_at, 'updated_by', split_part(coalesce(p.updated_name, p.created_name), ' ·', 1)) order by p.updated_at desc), '[]'::jsonb)
          from public.doc_pages p join public.teams t on t.id = p.team_id
          where p.team_id in (select public._team_tree(d.id)) and p.archived_at is null and not p.is_template
            and not exists (select 1 from public.doc_pages q where q.id = p.parent_id and q.kind = 'database') and public._doc_sees(s, p))) x
      from public.teams d join public.events e on e.id = d.event_id
      where d.parent_id is null and not e.draft and coalesce(e.ends_at, e.starts_at) > now() - interval '2 days' and public._sees_event(s, e.id)
        and exists (select 1 from public.team_members m where m.staff_id = s.id and m.team_id in (select public._team_tree(d.id)))) q));
end $$;

-- ---------------------------------------------------------------- the demo's work emails (an invented domain)
create or replace function public._uan_contacts_seed()
returns jsonb language plpgsql security definer set search_path = public as $$
declare e uuid := public._uan_demo_edition(); n int;
begin
  if e is null then return jsonb_build_object('ok', false); end if;
  update public.staff st set email = lower(replace(translate(split_part(st.name, ' ·', 1), 'ăâîșțşţĂÂÎȘȚŞŢ', 'aaiststAAISTST'), ' ', '.')) || '@festival.example'
  where st.email is null and st.role <> 'owner' and st.id in (select x.id from public._dir_people(e) x);
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'emails', n);
end $$;

grant execute on function public.uan_demo_people() to anon, authenticated;
grant execute on function public.uan_demo_login(uuid) to anon, authenticated;
grant execute on function public.uan_directory(text, text) to anon, authenticated;
grant execute on function public.tg_message(text, uuid, text) to anon, authenticated;
grant execute on function public.console_desk(text) to anon, authenticated;
revoke execute on function public._dept_tools(uuid) from public, anon, authenticated;
revoke execute on function public._my_depts(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._uan_demo_edition() from public, anon, authenticated;
revoke execute on function public._dir_people(uuid) from public, anon, authenticated;
revoke execute on function public._uan_contacts_seed() from public, anon, authenticated;

-- ---------------------------------------------------------------- the demo: one working document per department, the kind each role keeps
-- (after the organization seed; added once, found again by title)
create or replace function public._uan_role_docs_seed()
returns jsonb language plpgsql security definer set search_path = public as $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027'); n int := 0;
  t_gm uuid; t_org uuid; t_prod uuid; t_fb uuid; t_sales uuid; t_pr uuid; t_part uuid; t_soc uuid; t_ops uuid;
  h_gm uuid; h_org uuid; h_prod uuid; h_fb uuid; h_sales uuid; h_pr uuid; h_part uuid; h_soc uuid; h_ops uuid;
  dept_head constant text := 'select m.staff_id from public.team_members m where m.team_id = $1 and m.lead order by m.staff_id limit 1';
begin
  if bp is null then return jsonb_build_object('ok', false); end if;
  select id into t_gm from public.teams where event_id = bp and parent_id is null and name = 'Management general';
  select id into t_org from public.teams where event_id = bp and parent_id is null and name = 'Organizare eveniment';
  select id into t_prod from public.teams where event_id = bp and parent_id is null and name = 'Producție și site';
  select id into t_fb from public.teams where event_id = bp and parent_id is null and name = 'F&B';
  select id into t_sales from public.teams where event_id = bp and parent_id is null and name = 'Vânzări';
  select id into t_pr from public.teams where event_id = bp and parent_id is null and name = 'PR și comunicare';
  select id into t_part from public.teams where event_id = bp and parent_id is null and name = 'Parteneriate';
  select id into t_soc from public.teams where event_id = bp and parent_id is null and name = 'Social media și reclame';
  select id into t_ops from public.teams where event_id = bp and parent_id is null and name = 'Operațiuni';
  if t_gm is null or t_ops is null then return jsonb_build_object('ok', false, 'error', 'no_departments'); end if;
  execute dept_head using t_gm into h_gm; execute dept_head using t_org into h_org; execute dept_head using t_prod into h_prod;
  execute dept_head using t_fb into h_fb; execute dept_head using t_sales into h_sales; execute dept_head using t_pr into h_pr;
  execute dept_head using t_part into h_part; execute dept_head using t_soc into h_soc; execute dept_head using t_ops into h_ops;

  perform public._org_page(bp, t_gm, 'Ședința săptămânală a șefilor de departament', 'people', public._org_blocks('gw', array[
    'callout|Luni la 10:00, 45 de minute. Fiecare șef vine cu cifrele din UAN, nu cu prezentări.',
    'h2|Ordinea de zi',
    'ol|Pașii întârziați din plan, pe departamente: cine, ce lipsește, noua dată.',
    'ol|Bugetul: mutările care așteaptă aprobare și ce s-a angajat de săptămâna trecută.',
    'ol|Ce are nevoie un departament de la altul săptămâna asta.',
    'ol|Deciziile luate: se scriu în pagină cu blocul „Decizie”.',
    'h2|Reguli',
    'ul|Ce nu se rezolvă în 5 minute merge într-o discuție separată, cu cei implicați.',
    'ul|Cine lipsește trimite un înlocuitor care poate decide.',
    'todo|Andreea trimite rezumatul în grupul de Telegram până la 12:00.']), h_gm, 6);
  perform public._org_page(bp, t_org, 'Autorizații: cine le emite și până când', 'shield', public._org_blocks('ow', array[
    'callout|Lista tuturor autorizațiilor ediției. Fiecare are un responsabil și un termen în planul departamentului.',
    'table|Autorizație;Emitent;Depunem până la;Responsabil//Autorizația de funcționare;Primăria Costinești;15 mai;Alina Cozma//Avizul pentru evenimente;ISU Constanța;15 aprilie;Alina Cozma//Planul de pază;Poliția și Jandarmeria;15 iunie;Ștefan Dragomir//Acordul pentru ocuparea domeniului public;Primăria Costinești;1 martie;Alina Cozma//Avizul sanitar pentru alimentație publică;DSP Constanța;1 iunie;Tudor Iacob',
    'h2|După fiecare depunere',
    'ul|Numărul de înregistrare și copia se pun în pagina „Autorizații, contracte și dosarul de siguranță”.',
    'ul|Pasul din plan se bifează doar când avem documentul emis, nu la depunere.']), h_org, 9);
  perform public._org_page(bp, t_prod, 'Montajul pe zile', 'calendar', public._org_blocks('pw', array[
    'callout|Ce se montează în fiecare zi, cine răspunde și ce furnizor e pe site. Livrările au ora lor în Producție › Livrări.',
    'table|Zi;Ce montăm;Cine răspunde//28 iunie;Scena principală: structura;Victor Enache//29 iunie;Scena principală: acoperiș și rigging;Victor Enache//30 iunie;Gardurile perimetrului;George Neagu//1 iulie;Scena B și zona VIP;Victor Enache//2 iulie;Porțile și toaletele;George Neagu//3 iulie;Sunet și lumini, toate scenele;Victor Enache//5 iulie;Inspecția ISU a structurilor;Victor Enache',
    'h2|Reguli pe site',
    'ul|Nimeni nu urcă pe structură fără echipament și fără să fie pe lista zilei.',
    'ul|Camioanele intră doar pe intervalul rezervat la doc.']), h_prod, 5);
  perform public._org_page(bp, t_fb, 'Regulile pentru comercianți pe site', 'truck', public._org_blocks('fw', array[
    'callout|Le trimitem fiecărui comerciant odată cu contractul. Cine nu le respectă pierde locul.',
    'h2|Înainte de festival',
    'todo|Avizul sanitar și cazierul fiscal trimise în UAN.',
    'todo|Casa de marcat legată la sistemul cashless.',
    'todo|Asigurarea de răspundere civilă valabilă pe toate zilele.',
    'h2|În timpul festivalului',
    'ul|Livrările doar între 08:00 și 11:00, pe poarta de serviciu.',
    'ul|Prețurile afișate la vedere, în lei și în credite cashless.',
    'ul|Deșeurile sortate, ridicate de două ori pe zi.',
    'ul|Alcool doar pentru cei care arată brățara de vârstă verificată.']), h_fb, 7);
  perform public._org_page(bp, t_sales, 'Răspunsuri pentru clienți', 'ticket', public._org_blocks('sw', array[
    'callout|Ce răspundem la întrebările care vin cel mai des. Excepțiile le aprobă Sorina.',
    'table|Întrebare;Răspuns;Excepții aprobă//Pot schimba numele de pe abonament?;Da, prin revânzare sau transfer din cont, până pe 1 iulie.;Sorina Mateescu//Am pierdut brățara;Se blochează și primești alta la punctul de ridicare, cu actul de identitate.;Ioana Sârbu//Vreau banii înapoi;Biletele nu se rambursează; le poți revinde pe platformă.;Sorina Mateescu//Cardul cashless are bani rămași;Se rambursează automat în 30 de zile după festival.;Ioana Sârbu',
    'h2|Ton',
    'p|Scurt, politicos, cu pasul următor clar. Fără promisiuni pe care nu le putem ține.']), h_sales, 4);
  perform public._org_page(bp, t_pr, 'Acreditarea media: cum lucrăm', 'megaphone', public._org_blocks('rw', array[
    'callout|Jurnaliștii cer acreditare din pagina de presă; noi aprobăm în UAN, la Acreditări.',
    'h2|Cine primește acreditare',
    'ul|Redacții cu o publicare despre festival în ultimul an.',
    'ul|Fotografi cu o comandă de la o redacție.',
    'ul|Creatori de conținut cu o colaborare scrisă cu Parteneriate.',
    'h2|Pașii',
    'ol|Matei verifică cererea în 48 de ore.',
    'ol|Diana aprobă lista finală pe 25 iunie.',
    'ol|Acreditările se ridică de la biroul de presă, cu actul de identitate.',
    'todo|Lista finală trimisă porților și biroului de presă.']), h_pr, 8);
  perform public._org_page(bp, t_part, 'Activările partenerilor pe site', 'star', public._org_blocks('aw', array[
    'callout|Fiecare activare are un loc pe hartă, un program și un om de contact la noi.',
    'h2|Ce ne trimite fiecare partener',
    'todo|Planul standului, cu dimensiuni și curent.',
    'todo|Lista echipei pentru acreditare.',
    'todo|Ce produce și ce împarte publicului.',
    'h2|Ce verificăm noi',
    'ul|Locul se potrivește cu planul site-ului; Victor confirmă.',
    'ul|Nu blochează căile de evacuare; Radu confirmă.',
    'ul|Livrabilele promise apar în Parteneri › Sponsori, cu termenul lor.']), h_part, 10);
  perform public._org_page(bp, t_soc, 'Postările din timpul festivalului', 'calendar', public._org_blocks('cw', array[
    'callout|Cine postează, ce și cine aprobă, din 7 până pe 11 iulie.',
    'table|Ce postăm;Cine postează;Cine aprobă//Programul zilei, la 12:00;Teodora Nedelcu;Alexandru Bucur//Momente de pe scenă;Teodora Nedelcu;—//Anunțuri de siguranță (vreme, evacuare);Alexandru Bucur;Camera de control//Schimbări în program;Alexandru Bucur;Bianca Stan',
    'h2|Niciodată',
    'ul|Nu postăm despre incidente înainte de comunicatul aprobat de Diana.',
    'ul|Nu răspundem public la reclamații despre bani: le trimitem la Vânzări.']), h_soc, 3);
  perform public._org_page(bp, t_ops, 'Canalele radio și cine răspunde', 'shield', public._org_blocks('xw', array[
    'callout|Toată echipa de pe teren ascultă canalul echipei și canalul 1. Camera de control e pe toate.',
    'table|Canal;Cine;Pentru ce//1;Camera de control;Urgențe și decizii pentru tot site-ul//2;Securitate și acces;Porți, perimetru, aglomerație//3;Medical;Intervenții, ambulanțe//4;Producție;Scene, curent, structuri//5;F&B și curățenie;Baruri, stocuri, deșeuri',
    'h2|Cum anunți o urgență',
    'ol|Spui „Urgență” de două ori pe canalul 1.',
    'ol|Unde ești, ce s-a întâmplat, de ce ai nevoie.',
    'ol|Rămâi pe canal până răspunde camera de control.']), h_ops, 2);
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'pages', (select count(*) from public.doc_pages where event_id = bp and title in ('Ședința săptămânală a șefilor de departament',
    'Autorizații: cine le emite și până când', 'Montajul pe zile', 'Regulile pentru comercianți pe site', 'Răspunsuri pentru clienți', 'Acreditarea media: cum lucrăm',
    'Activările partenerilor pe site', 'Postările din timpul festivalului', 'Canalele radio și cine răspunde')));
end $$;
revoke execute on function public._uan_role_docs_seed() from public, anon, authenticated;
