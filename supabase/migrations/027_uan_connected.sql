-- 027 · UAN, the screens connected (12 Dec 2026, local only).
-- A to-do in a page can be given to someone, with a date and a team: it becomes a step of the edition's plan (event_steps
-- with team_id, doc_page, doc_block), so it is on that person's Home, in the plan and on the team's page, and ticking it
-- anywhere ticks it everywhere; its title follows the line's text. A "Decizie" block is a record (doc_decisions), kept in
-- step with its page by a trigger and shown on the team's page and the edition's overview. Every team of an edition has a
-- planning page (console_team): its tasks, a timeline, its decisions, its pages, its people. Pages link to screens
-- (#/e/<slug>/<section>, a team, a plan step) and to other pages; the screens list the pages that link to them (uan_links,
-- docs_links). Mentions in pages and comments, and tasks given to someone, notify them. Team leads manage their team's tasks.

alter table public.event_steps add column if not exists team_id uuid references public.teams(id) on delete set null;
alter table public.event_steps add column if not exists doc_page uuid references public.doc_pages(id) on delete set null;
alter table public.event_steps add column if not exists doc_block text;
create index if not exists event_steps_team_idx on public.event_steps(team_id) where team_id is not null;
create index if not exists event_steps_doc_idx on public.event_steps(doc_page) where doc_page is not null;

create table if not exists public.doc_decisions (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.doc_pages(id) on delete cascade,
  block_id text not null,
  event_id uuid references public.events(id) on delete cascade,
  team_id uuid references public.teams(id) on delete set null,
  body text not null,
  decided_by uuid references public.staff(id) on delete set null,
  decided_name text,
  decided_at timestamptz not null default now(),
  recorded_by uuid references public.staff(id) on delete set null,
  withdrawn_at timestamptz,
  unique (page_id, block_id)
);
alter table public.doc_decisions enable row level security;
create index if not exists doc_decisions_event_idx on public.doc_decisions(event_id, decided_at desc);

-- ---------------------------------------------------------------- helpers
-- a block's text without its markup
create or replace function public._doc_plain(p text)
returns text language sql immutable set search_path = public as $$
  select btrim(regexp_replace(replace(replace(replace(replace(replace(replace(regexp_replace(coalesce(p, ''), '<[^>]*>', '', 'g'),
    '&nbsp;', ' '), '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&amp;', '&'), '\s+', ' ', 'g'))
$$;
-- the plan's phase a date falls in
create or replace function public._phase_for(e public.events, d date)
returns text language sql stable set search_path = public as $$
  select case when d is null then 'pregatire'
    when d > (coalesce(e.ends_at, e.starts_at) at time zone 'Europe/Bucharest')::date then 'dupa'
    when d >= (e.starts_at at time zone 'Europe/Bucharest')::date then 'ziua'
    else 'pregatire' end
$$;
-- someone who works on the edition: owner and finance always, the others while they are on it
create or replace function public._works_on(st public.staff, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select st.id is not null and st.active and (st.role in ('owner', 'finance')
    or exists (select 1 from public.event_staff es where es.event_id = p_event and es.staff_id = st.id))
$$;
-- a team and every team under it
create or replace function public._team_tree(p_team uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  with recursive dn as (select id from public.teams where id = p_team union all select t.id from public.teams t join dn on t.parent_id = dn.id)
  select id from dn
$$;

-- ---------------------------------------------------------------- the plan (redefined from 013): a team step carries its team and its page
create or replace function public._plan(e public.events)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by (x->>'sort')::int, x->>'due_on' nulls last, x->>'created_at'), '[]'::jsonb) from (
    select jsonb_build_object(
      'key', d.key, 'phase', d.phase, 'sort', d.sort, 'section', d.section, 'title', d.title,
      'role', case when public._scale(e) = 'small' then coalesce(d.role_small, d.role) else d.role end,
      'why', case public._scale(e) when 'small' then d.why_small when 'medium' then d.why_medium else d.why_large end,
      'auto', coalesce((a.j->>'done')::boolean, false),
      'done', coalesce((a.j->>'done')::boolean, false) or coalesce(t.done, false),
      'progress', a.j->>'progress', 'have', a.j->'have', 'need', a.j->'need',
      'done_by', t.done_by, 'done_at', t.done_at, 'due_on', t.due_on, 'custom', false,
      'assignee', t.assignee, 'assignee_name', (select name from public.staff where id = t.assignee)) as x
    from public._plan_def() d
    cross join lateral (select public._plan_auto(e, d.key) as j) a
    left join public.event_tasks t on t.event_id = e.id and t.key = d.key
    where public._scale(e) = any (d.scales)
    union all
    select jsonb_build_object(
      'key', 'c-' || c.id, 'phase', c.phase, 'sort', public._phase_sort(c.phase), 'section', c.section, 'title', c.title,
      'role', c.role, 'why', c.why, 'auto', false, 'done', c.done, 'progress', null, 'have', null, 'need', null,
      'done_by', c.done_by, 'done_at', c.done_at, 'due_on', c.due_on, 'custom', true,
      'created_by', split_part(c.created_by, ' ·', 1), 'created_by_id', c.created_by_id, 'created_at', c.created_at,
      'assignee', c.assignee, 'assignee_name', (select name from public.staff where id = c.assignee),
      'team', c.team_id, 'team_name', (select name from public.teams where id = c.team_id), 'doc', c.doc_page, 'block', c.doc_block)
    from public.event_steps c where c.event_id = e.id) p
$$;

-- ---------------------------------------------------------------- a step given to someone (redefined from 015): not when they gave it to themselves;
-- the notification opens the line in its page, or the step in the plan
create or replace function public._assign_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare e public.events; ttl text; j jsonb := to_jsonb(new); link text;
begin
  if new.assignee is not null and (tg_op = 'INSERT' or new.assignee is distinct from old.assignee)
     and new.assignee::text is distinct from nullif(current_setting('uan.actor', true), '') then
    select * into e from public.events where id = new.event_id;
    ttl := case when tg_table_name = 'event_steps' then j->>'title' else (select x.title from public._plan_def() x where x.key = j->>'key' limit 1) end;
    link := case when j->>'doc_page' is not null then '#/docs/' || (j->>'doc_page') || '?b=' || coalesce(j->>'doc_block', '')
      else '#/e/' || e.slug || '/plan?step=' || case when tg_table_name = 'event_steps' then 'c-' || (j->>'id') else j->>'key' end end;
    perform public._notify(new.assignee, 'assignment', 'Ți s-a dat un pas din plan',
      coalesce(e.name || ': ', '') || coalesce(ttl, 'un pas') || coalesce(' · până pe ' || to_char((j->>'due_on')::date, 'DD.MM.YYYY'), ''), link, new.event_id);
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- saving a page (redefined from 023): icon names up to 24 characters
create or replace function public.docs_save(p_session text, p_id uuid, p_base int, p_title text, p_icon text, p_content jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; lv public.doc_versions; nv int; ic text := nullif(left(coalesce(p_icon, ''), 24), '');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id for update;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if not public._doc_edits(s, p) then return public._err('permission_denied'); end if;
  if jsonb_typeof(p_content) <> 'array' then return public._err('bad_input'); end if;
  -- someone else saved since this person loaded the page: don't overwrite their work
  if p.version <> p_base and p.updated_by is distinct from s.id then
    return jsonb_build_object('ok', false, 'error', 'changed_meanwhile', 'version', p.version, 'by', p.updated_name, 'at', p.updated_at);
  end if;
  if p.title = left(coalesce(p_title, ''), 200) and p.icon is not distinct from ic and p.content = p_content then
    return jsonb_build_object('ok', true, 'version', p.version, 'unchanged', true);
  end if;
  select * into lv from public.doc_versions where page_id = p.id and version = p.version;
  -- one person's saves within 10 minutes are one version
  if lv.by_staff = s.id and lv.started_at > now() - interval '10 minutes' and lv.version > 1 then
    nv := p.version;
    update public.doc_versions set title = left(coalesce(p_title, ''), 200), content = p_content, at = now() where page_id = p.id and version = nv;
  else
    nv := p.version + 1;
    insert into public.doc_versions(page_id, version, title, content, by_staff, by_name) values (p.id, nv, left(coalesce(p_title, ''), 200), p_content, s.id, s.name);
  end if;
  update public.doc_pages set title = left(coalesce(p_title, ''), 200), icon = ic, content = p_content, version = nv,
    updated_by = s.id, updated_name = s.name, updated_at = now() where id = p.id;
  return jsonb_build_object('ok', true, 'version', nv);
end $$;

-- ---------------------------------------------------------------- after a page's text changes: decisions, task titles, mentions
create or replace function public._doc_after_save()
returns trigger language plpgsql security definer set search_path = public as $$
declare actor public.staff; b jsonb; ids text[] := '{}'; plain text; who_id uuid; who_name text; tm uuid;
  old_m text[] := '{}'; mt record; st public.staff;
  uuid_re constant text := 'data-p=\W{1,2}([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
begin
  if tg_op = 'UPDATE' and new.content is not distinct from old.content then return new; end if;
  if jsonb_typeof(new.content) <> 'array' then return new; end if;
  select * into actor from public.staff where id = coalesce(new.updated_by, new.created_by);

  -- decisions: a "Decizie" block is a record of the edition, or of a team
  for b in select x from jsonb_array_elements(new.content) x where x->>'t' = 'decision' and coalesce(x->>'id', '') <> '' loop
    plain := left(public._doc_plain(b->>'x'), 500);
    continue when length(plain) < 2;
    ids := ids || (b->>'id');
    who_id := null; who_name := null; tm := null;
    if coalesce(b->>'who', '') ~ '^[0-9a-f]{8}-[0-9a-f-]{27}$' then select id, name into who_id, who_name from public.staff where id = (b->>'who')::uuid; end if;
    if coalesce(b->>'team', '') ~ '^[0-9a-f]{8}-[0-9a-f-]{27}$' then select id into tm from public.teams where id = (b->>'team')::uuid and event_id = new.event_id; end if;
    insert into public.doc_decisions as dd (page_id, block_id, event_id, team_id, body, decided_by, decided_name, recorded_by)
    values (new.id, b->>'id', new.event_id, coalesce(tm, new.team_id), plain, coalesce(who_id, actor.id), coalesce(who_name, actor.name), actor.id)
    on conflict (page_id, block_id) do update set body = excluded.body, team_id = excluded.team_id, event_id = excluded.event_id,
      decided_by = case when who_id is not null then excluded.decided_by else dd.decided_by end,
      decided_name = case when who_id is not null then excluded.decided_name else dd.decided_name end, withdrawn_at = null
    where dd.body is distinct from excluded.body or dd.team_id is distinct from excluded.team_id or dd.withdrawn_at is not null
      or (who_id is not null and dd.decided_by is distinct from who_id);
  end loop;
  update public.doc_decisions set withdrawn_at = now() where page_id = new.id and withdrawn_at is null and not (block_id = any (ids));

  -- a task's title follows the text of its line
  update public.event_steps es set title = left(public._doc_plain(replace(x->>'x', '>@', '>')), 120)
  from jsonb_array_elements(new.content) x
  where x->>'t' = 'todo' and es.id::text = x->>'task' and es.doc_page = new.id
    and length(public._doc_plain(x->>'x')) >= 3 and es.title <> left(public._doc_plain(replace(x->>'x', '>@', '>')), 120);

  -- someone newly mentioned, who may see the page, hears about it
  if new.archived_at is null and actor.id is not null and new.content::text ~ 'data-p=' then
    if tg_op = 'UPDATE' then old_m := array(select distinct m[1] from regexp_matches(old.content::text, uuid_re, 'g') m); end if;
    for mt in select distinct on (m[1]) m[1] as sid, x->>'id' as blk, coalesce(x->>'x', '') as body
              from jsonb_array_elements(new.content) x, regexp_matches(x::text, uuid_re, 'g') m order by m[1] loop
      continue when mt.sid = any (old_m) or mt.sid = actor.id::text;
      select * into st from public.staff where id = mt.sid::uuid and active;
      continue when st.id is null or not public._doc_sees(st, new);
      perform public._notify(st.id, 'mention', split_part(actor.name, ' ·', 1) || ' te-a menționat în „' || coalesce(nullif(new.title, ''), 'Fără titlu') || '”',
        nullif(left(public._doc_plain(mt.body), 300), ''), '#/docs/' || new.id || '?b=' || coalesce(mt.blk, ''), new.event_id);
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists doc_pages_after_save on public.doc_pages;
create trigger doc_pages_after_save after insert or update of content on public.doc_pages for each row execute function public._doc_after_save();

-- ---------------------------------------------------------------- a to-do given to someone: a step of the edition's plan
create or replace function public.docs_task_set(p_session text, p_id uuid, p_block text, p_title text, p_assignee uuid, p_due date, p_team uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; e public.events; a public.staff; c public.event_steps; tm public.teams;
  ttl text := left(public._doc_plain(replace(coalesce(p_title, ''), '>@', '>')), 120); sid uuid; n int; in_team boolean;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if p.event_id is null then return public._err('no_edition'); end if;
  if not public._doc_edits(s, p) then return public._err('permission_denied'); end if;
  select * into e from public.events where id = p.event_id;
  if length(ttl) < 3 or length(coalesce(p_block, '')) not between 1 and 40 then return public._err('bad_input'); end if;
  select * into a from public.staff where id = p_assignee;
  if not public._works_on(a, e.id) then return public._err('not_on_event'); end if;
  if not public._doc_sees(a, p) then return public._err('cannot_see_page'); end if;
  if p_team is not null then
    select * into tm from public.teams where id = p_team and event_id = e.id;
    if tm.id is null then return public._err('bad_input'); end if;
  end if;
  in_team := tm.id is not null and exists (select 1 from public.team_members m where m.staff_id = a.id and m.team_id in (select public._team_tree(tm.id)));
  select * into c from public.event_steps where doc_page = p.id and doc_block = p_block;
  -- who may: whoever runs the edition; anyone, for themselves; a team's lead, to someone in that team
  if not (public._runs_event(s, e.id)
          or (a.id = s.id and (c.id is null or c.created_by_id = s.id or c.assignee = s.id))
          or (in_team and public._leads_team(s, tm.id) and (c.id is null or c.created_by_id = s.id or (c.team_id is not null and public._leads_team(s, c.team_id))))) then
    perform public._audit_ev(s.name, s.role, 'Încercare de a da o sarcină', e.name || ': ' || ttl, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  perform set_config('uan.actor', s.id::text, true);
  if c.id is null then
    select count(*) into n from public.event_steps where event_id = e.id;
    if n >= 200 then return public._err('too_many_steps'); end if;
    insert into public.event_steps(event_id, title, role, phase, section, due_on, assignee, team_id, doc_page, doc_block, created_by, created_by_id)
    values (e.id, ttl, a.role, public._phase_for(e, p_due), 'plan', p_due, a.id, tm.id, p.id, p_block, s.name, s.id) returning id into sid;
    perform public._audit_ev(s.name, s.role, 'Sarcină dată dintr-un document', e.name || ': ' || ttl || ' → ' || a.name
      || coalesce(' · până pe ' || to_char(p_due, 'DD.MM.YYYY'), ''), 'allowed', e.id);
  else
    update public.event_steps set title = ttl, role = a.role, assignee = a.id, due_on = p_due, phase = public._phase_for(e, p_due), team_id = tm.id where id = c.id;
    sid := c.id;
    perform public._audit_ev(s.name, s.role, 'Sarcină schimbată', e.name || ': ' || ttl || ' → ' || a.name
      || coalesce(' · până pe ' || to_char(p_due, 'DD.MM.YYYY'), ''), 'allowed', e.id);
  end if;
  return jsonb_build_object('ok', true, 'key', 'c-' || sid);
end $$;

-- the line is a plain to-do again: the step leaves the plan
create or replace function public.docs_task_drop(p_session text, p_id uuid, p_block text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; c public.event_steps; e public.events;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  select * into c from public.event_steps where doc_page = p.id and doc_block = p_block;
  if c.id is null then return jsonb_build_object('ok', true, 'removed', false); end if;
  select * into e from public.events where id = c.event_id;
  if not (public._runs_event(s, e.id) or c.created_by_id = s.id or (c.team_id is not null and public._leads_team(s, c.team_id))) then
    return public._err('permission_denied');
  end if;
  delete from public.event_steps where id = c.id;
  perform public._audit_ev(s.name, s.role, 'Sarcină scoasă din plan', e.name || ': ' || c.title, 'allowed', e.id);
  return jsonb_build_object('ok', true, 'removed', true);
end $$;

-- ---------------------------------------------------------------- what a page is connected to: its tasks, decisions, the pages that link to it,
-- and, on an edition's page, who may be given a task, the teams and the plan's steps to link to
create or replace function public.docs_links(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; e public.events; today date := (now() at time zone 'Europe/Bucharest')::date;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if p.event_id is not null then select * into e from public.events where id = p.event_id; end if;
  return jsonb_build_object('ok', true,
    'tasks', (select coalesce(jsonb_object_agg(c.doc_block, jsonb_build_object('key', 'c-' || c.id, 'done', c.done, 'done_by', c.done_by, 'due_on', c.due_on,
        'assignee', c.assignee, 'assignee_name', (select name from public.staff where id = c.assignee), 'team', c.team_id,
        'team_name', (select name from public.teams where id = c.team_id), 'state', c.state, 'late', not c.done and c.due_on < today,
        'created_by_id', c.created_by_id)), '{}'::jsonb)
      from public.event_steps c where c.doc_page = p.id and c.doc_block is not null),
    'decisions', (select coalesce(jsonb_object_agg(d.block_id, jsonb_build_object('by', d.decided_name, 'by_id', d.decided_by, 'at', d.decided_at,
        'team', d.team_id, 'team_name', (select name from public.teams where id = d.team_id))), '{}'::jsonb)
      from public.doc_decisions d where d.page_id = p.id and d.withdrawn_at is null),
    'backlinks', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'title', q.title, 'icon', q.icon, 'kind', q.kind) order by q.updated_at desc), '[]'::jsonb)
      from public.doc_pages q where q.id <> p.id and q.archived_at is null and q.content::text like '%#/docs/' || p.id::text || '%' and public._doc_sees(s, q)),
    'edition', case when e.id is null then null else jsonb_build_object('slug', e.slug, 'name', e.name, 'run', public._runs_event(s, e.id),
      'leads', (select coalesce(jsonb_agg(t.id), '[]'::jsonb) from public.teams t where t.event_id = e.id and public._leads_team(s, t.id)),
      'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'parent', t.parent_id) order by t.sort, t.created_at), '[]'::jsonb)
        from public.teams t where t.event_id = e.id),
      'people', (select coalesce(jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'role', st.role, 'title', st.title, 'sees', public._doc_sees(st, p),
          'teams', (select coalesce(jsonb_agg(m.team_id), '[]'::jsonb) from public.team_members m join public.teams t on t.id = m.team_id where t.event_id = e.id and m.staff_id = st.id))
          order by st.name), '[]'::jsonb)
        from public.staff st where public._works_on(st, e.id)),
      'steps', (select coalesce(jsonb_agg(jsonb_build_object('key', x->>'key', 'title', x->>'title', 'done', (x->>'done')::boolean)), '[]'::jsonb)
        from jsonb_array_elements(public._plan(e)) x)) end);
end $$;

-- ---------------------------------------------------------------- an edition's connections, for its screens: the pages each screen is linked
-- from, the decisions, the teams' work, and the titles of the pages the person may open
create or replace function public.uan_links(p_session text, p_slug text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; today date := (now() at time zone 'Europe/Bucharest')::date;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  return (with vis as (select p.id, p.title, p.icon, p.kind, p.team_id, p.event_id, p.parent_id, p.content from public.doc_pages p
                       where (p.event_id = e.id or p.event_id is null) and p.archived_at is null and public._doc_sees(s, p)),
    refs as (select distinct m[1] || coalesce(m[2], '') as target, v.id, v.title, v.icon, v.kind
             from vis v, regexp_matches(v.content::text, '#/e/' || e.slug || '/([a-z]+)(/[0-9a-f-]{36}|\?step=[A-Za-z0-9_-]+)?', 'g') m),
    dec as (select d.*, v.title as page_title from public.doc_decisions d join vis v on v.id = d.page_id where d.event_id = e.id and d.withdrawn_at is null)
  select jsonb_build_object('ok', true,
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title, 'icon', v.icon, 'kind', v.kind, 'team', v.team_id)), '[]'::jsonb) from vis v where v.event_id = e.id),
    'refs', (select coalesce(jsonb_agg(jsonb_build_object('target', r.target, 'id', r.id, 'title', r.title, 'icon', r.icon, 'kind', r.kind)), '[]'::jsonb) from refs r),
    'decisions', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'body', d.body, 'by', d.decided_name, 'at', d.decided_at, 'team', d.team_id,
        'team_name', (select name from public.teams where id = d.team_id), 'page', d.page_id, 'page_title', d.page_title, 'block', d.block_id) order by d.decided_at desc), '[]'::jsonb)
      from (select * from dec order by decided_at desc limit 30) d),
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'parent', t.parent_id, 'name', t.name, 'gates', t.gates,
        'leads', (select coalesce(jsonb_agg(st.name order by st.name), '[]'::jsonb) from public.team_members m join public.staff st on st.id = m.staff_id where m.team_id = t.id and m.lead),
        'members', (select count(*) from public.team_members m where m.team_id = t.id), 'mine', exists (select 1 from public.team_members m where m.team_id = t.id and m.staff_id = s.id),
        'open', x.open, 'late', x.late, 'next_due', x.next_due,
        'decisions', (select count(*) from dec where dec.team_id in (select public._team_tree(t.id)))) order by t.sort, t.created_at), '[]'::jsonb)
      from public.teams t cross join lateral (select count(*) filter (where not c.done) as open, count(*) filter (where not c.done and c.due_on < today) as late,
          min(c.due_on) filter (where not c.done and c.due_on >= today) as next_due
        from public.event_steps c where c.event_id = e.id and c.team_id in (select public._team_tree(t.id))) x
      where t.event_id = e.id)));
end $$;

-- ---------------------------------------------------------------- one team's planning page
create or replace function public.console_team(p_session text, p_team uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; tm public.teams; e public.events; sub uuid[]; today date := (now() at time zone 'Europe/Bucharest')::date;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into tm from public.teams where id = p_team;
  if tm.id is null then return public._err('not_found'); end if;
  select * into e from public.events where id = tm.event_id;
  if not public._sees_event(s, e.id) then return public._err('not_found'); end if;
  sub := array(select public._team_tree(tm.id));
  return jsonb_build_object('ok', true,
    'can', jsonb_build_object('run', public._runs_event(s, e.id), 'manage', public._runs_event(s, e.id) or public._leads_team(s, tm.id),
      'member', exists (select 1 from public.team_members m where m.team_id = any (sub) and m.staff_id = s.id)),
    'me', s.id,
    'event', jsonb_build_object('slug', e.slug, 'name', e.name, 'accent', e.accent, 'starts_at', e.starts_at, 'ends_at', e.ends_at),
    'team', jsonb_build_object('id', tm.id, 'name', tm.name, 'gates', tm.gates,
      'gate_names', (select coalesce(jsonb_agg(g.name order by g.sort), '[]'::jsonb) from public.event_gates g where g.event_id = e.id and g.key = any (tm.gates))),
    'path', (with recursive up as (select id, parent_id, name, 0 as d from public.teams where id = tm.parent_id
               union all select t.id, t.parent_id, t.name, up.d + 1 from public.teams t join up on t.id = up.parent_id)
             select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by d desc), '[]'::jsonb) from up),
    'subteams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name,
        'members', (select count(distinct m.staff_id) from public.team_members m where m.team_id in (select public._team_tree(t.id))),
        'open', (select count(*) from public.event_steps c where c.event_id = e.id and not c.done and c.team_id in (select public._team_tree(t.id)))) order by t.sort, t.created_at), '[]'::jsonb)
      from public.teams t where t.parent_id = tm.id),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'role', z.role, 'title', z.title, 'lead', z.lead, 'team', z.team_name, 'here', z.here,
        'open', (select count(*) from public.event_steps c where c.event_id = e.id and c.assignee = z.id and not c.done),
        'late', (select count(*) from public.event_steps c where c.event_id = e.id and c.assignee = z.id and not c.done and c.due_on < today))
        order by z.here desc, z.lead desc, z.name), '[]'::jsonb)
      from (select distinct on (st.id) st.id, st.name, st.role, st.title, m.lead and t.id = tm.id as lead, t.name as team_name, t.id = tm.id as here
            from public.team_members m join public.teams t on t.id = m.team_id join public.staff st on st.id = m.staff_id
            where m.team_id = any (sub) and st.active order by st.id, (t.id = tm.id) desc, m.lead desc) z),
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('key', 'c-' || c.id, 'title', c.title, 'done', c.done, 'done_by', c.done_by, 'done_at', c.done_at,
        'due_on', c.due_on, 'assignee', c.assignee, 'assignee_name', (select name from public.staff where id = c.assignee), 'role', c.role, 'state', c.state,
        'team', c.team_id, 'team_name', t.name, 'created_by_id', c.created_by_id, 'late', not c.done and c.due_on < today,
        'doc', case when dp.id is not null and public._doc_sees(s, dp) then jsonb_build_object('id', dp.id, 'title', dp.title, 'block', c.doc_block) end)
        order by c.done, c.due_on nulls last, c.created_at), '[]'::jsonb)
      from public.event_steps c join public.teams t on t.id = c.team_id left join public.doc_pages dp on dp.id = c.doc_page and dp.archived_at is null
      where c.event_id = e.id and c.team_id = any (sub)),
    'decisions', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'body', d.body, 'by', d.decided_name, 'at', d.decided_at, 'team', d.team_id,
        'team_name', (select name from public.teams where id = d.team_id), 'page', dp.id, 'page_title', dp.title, 'block', d.block_id) order by d.decided_at desc), '[]'::jsonb)
      from public.doc_decisions d join public.doc_pages dp on dp.id = d.page_id
      where d.team_id = any (sub) and d.withdrawn_at is null and dp.archived_at is null and public._doc_sees(s, dp)),
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('id', dp.id, 'title', dp.title, 'icon', dp.icon, 'kind', dp.kind, 'updated_at', dp.updated_at,
        'updated_by', dp.updated_name, 'team_name', (select name from public.teams where id = dp.team_id)) order by dp.updated_at desc), '[]'::jsonb)
      from public.doc_pages dp where dp.team_id = any (sub) and dp.archived_at is null and not dp.is_template
        and not exists (select 1 from public.doc_pages q where q.id = dp.parent_id and q.kind = 'database') and public._doc_sees(s, dp)),
    'linked', (select coalesce(jsonb_agg(jsonb_build_object('id', dp.id, 'title', dp.title, 'icon', dp.icon, 'kind', dp.kind)), '[]'::jsonb)
      from public.doc_pages dp where dp.archived_at is null and (dp.team_id is null or not (dp.team_id = any (sub)))
        and dp.content::text like '%#/e/' || e.slug || '/echipe/' || tm.id::text || '%' and public._doc_sees(s, dp)));
end $$;

-- a task for the team, given by its lead or by whoever runs the edition
create or replace function public.console_team_task_add(p_session text, p_team uuid, p_title text, p_assignee uuid, p_due date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; tm public.teams; e public.events; a public.staff; ttl text := left(btrim(coalesce(p_title, '')), 120); sid uuid; n int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into tm from public.teams where id = p_team;
  if tm.id is null then return public._err('not_found'); end if;
  select * into e from public.events where id = tm.event_id;
  if not public._sees_event(s, e.id) then return public._err('not_found'); end if;
  if not (public._runs_event(s, e.id) or public._leads_team(s, tm.id)) then
    perform public._audit_ev(s.name, s.role, 'Încercare de a da o sarcină', e.name || ': ' || tm.name || ' · ' || ttl, 'denied', e.id);
    return public._err('permission_denied');
  end if;
  if length(ttl) < 3 then return public._err('bad_input'); end if;
  select * into a from public.staff where id = p_assignee;
  if not public._works_on(a, e.id) then return public._err('not_on_event'); end if;
  if not public._runs_event(s, e.id) and not exists (select 1 from public.team_members m where m.staff_id = a.id and m.team_id in (select public._team_tree(tm.id))) then
    return public._err('not_in_team');
  end if;
  select count(*) into n from public.event_steps where event_id = e.id;
  if n >= 200 then return public._err('too_many_steps'); end if;
  perform set_config('uan.actor', s.id::text, true);
  insert into public.event_steps(event_id, title, role, phase, section, due_on, assignee, team_id, created_by, created_by_id)
  values (e.id, ttl, a.role, public._phase_for(e, p_due), 'plan', p_due, a.id, tm.id, s.name, s.id) returning id into sid;
  perform public._audit_ev(s.name, s.role, 'Sarcină dată echipei', e.name || ': ' || tm.name || ' · ' || ttl || ' → ' || a.name
    || coalesce(' · până pe ' || to_char(p_due, 'DD.MM.YYYY'), ''), 'allowed', e.id);
  return jsonb_build_object('ok', true, 'key', 'c-' || sid);
end $$;

-- the teams the person is in, at editions not over yet, with their work
create or replace function public.console_my_teams(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; today date := (now() at time zone 'Europe/Bucharest')::date;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  return jsonb_build_object('ok', true, 'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'lead', m.lead,
      'event', jsonb_build_object('slug', e.slug, 'name', e.name, 'accent', e.accent), 'open', x.open, 'late', x.late, 'mine', x.mine) order by e.starts_at, t.sort, t.created_at), '[]'::jsonb)
    from public.team_members m join public.teams t on t.id = m.team_id join public.events e on e.id = t.event_id
    cross join lateral (select count(*) filter (where not c.done) as open, count(*) filter (where not c.done and c.due_on < today) as late,
        count(*) filter (where not c.done and c.assignee = s.id) as mine
      from public.event_steps c where c.event_id = e.id and c.team_id in (select public._team_tree(t.id))) x
    where m.staff_id = s.id and public._sees_event(s, e.id) and not e.draft and coalesce(e.ends_at, e.starts_at) > now() - interval '2 days'));
end $$;

-- ---------------------------------------------------------------- the plan's steps (redefined from 013 and 015): a team's lead manages the team's steps
create or replace function public.console_task(p_session text, p_slug text, p_key text, p_done boolean, p_assignee uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; d record; r text; nm text; c public.event_steps; cid uuid; cur uuid; author uuid; ttl text; lead boolean := false;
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
  else
    select * into d from public._plan_def() x where x.key = p_key and public._scale(e) = any (x.scales);
    if not found then return public._err('bad_request'); end if;
    r := case when public._scale(e) = 'small' then coalesce(d.role_small, d.role) else d.role end;
    select assignee into cur from public.event_tasks where event_id = e.id and key = p_key;
    ttl := d.title;
  end if;
  if not (public._runs_event(s, e.id) or s.role = r or coalesce(cur = s.id, false) or coalesce(author = s.id, false) or lead) then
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

create or replace function public.console_step_due(p_session text, p_slug text, p_key text, p_due date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; cid uuid; ttl text; c public.event_steps;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if p_key like 'c-%' then
    begin cid := substr(p_key, 3)::uuid; exception when others then return public._err('bad_request'); end;
    select * into c from public.event_steps where id = cid and event_id = e.id;
    if c.id is null then return public._err('bad_request'); end if;
  end if;
  if not (public._runs_event(s, e.id) or (c.team_id is not null and public._leads_team(s, c.team_id))) then
    perform public._audit(s.name, s.role, 'Încercare stabilire termen', e.name, 'denied');
    return public._err('permission_denied');
  end if;
  if c.id is not null then
    update public.event_steps set due_on = p_due where id = c.id;
    ttl := c.title;
  else
    select x.title into ttl from public._plan_def() x where x.key = p_key and public._scale(e) = any (x.scales);
    if ttl is null then return public._err('bad_request'); end if;
    insert into public.event_tasks as et (event_id, key, due_on, updated_at) values (e.id, p_key, p_due, now())
    on conflict (event_id, key) do update set due_on = p_due, updated_at = now();
  end if;
  perform public._audit(s.name, s.role, 'Termen stabilit',
    e.name || ': ' || ttl || ' · ' || coalesce('până pe ' || to_char(p_due, 'DD.MM.YYYY'), 'fără termen'), 'allowed');
  return jsonb_build_object('ok', true);
end $$;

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
    if not (public._runs_event(s, e.id) or s.role = c.role or c.assignee = s.id or c.created_by_id = s.id
            or (c.team_id is not null and public._leads_team(s, c.team_id))) then return public._err('permission_denied'); end if;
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

create or replace function public.console_step_remove(p_session text, p_slug text, p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; e public.events; c public.event_steps; cid uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into e from public.events where slug = p_slug;
  if not found or not public._sees_event(s, e.id) then return public._err('event_not_found'); end if;
  if p_key not like 'c-%' then return public._err('bad_request'); end if;
  begin cid := substr(p_key, 3)::uuid; exception when others then return public._err('bad_request'); end;
  select * into c from public.event_steps where id = cid and event_id = e.id;
  if not found then return public._err('bad_request'); end if;
  if not (public._runs_event(s, e.id) or c.created_by_id = s.id or (c.team_id is not null and public._leads_team(s, c.team_id))) then
    perform public._audit(s.name, s.role, 'Încercare ștergere pas', e.name || ': ' || c.title, 'denied');
    return public._err('permission_denied');
  end if;
  delete from public.event_steps where id = c.id;
  perform public._audit(s.name, s.role, 'Pas scos din plan', e.name || ': ' || c.title, 'allowed');
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- comments (redefined from 023): mentions, and the discussion hears about a reply
drop function if exists public.docs_comment(text, uuid, text, text);
create or replace function public.docs_comment(p_session text, p_id uuid, p_block text, p_body text, p_mentions jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; cid uuid; body text := left(btrim(coalesce(p_body, '')), 2000); st public.staff; told uuid[] := '{}'; x text;
  link text; who text;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if length(body) = 0 then return public._err('bad_input'); end if;
  insert into public.doc_comments(page_id, block_id, staff_id, by_name, body) values (p.id, nullif(p_block, ''), s.id, s.name, body) returning id into cid;
  link := '#/docs/' || p.id || coalesce('?b=' || nullif(p_block, ''), '');
  who := split_part(s.name, ' ·', 1);
  -- the people mentioned: a list of ids, or {"ids": [...]} (a list of strings reaches the local server as text[])
  for x in select jsonb_array_elements_text(case jsonb_typeof(p_mentions) when 'array' then p_mentions
      when 'object' then case when jsonb_typeof(p_mentions->'ids') = 'array' then p_mentions->'ids' else '[]'::jsonb end else '[]'::jsonb end) loop
    continue when x !~ '^[0-9a-f]{8}-[0-9a-f-]{27}$';
    select * into st from public.staff where id = x::uuid and active;
    continue when st.id is null or st.id = s.id or st.id = any (told) or not public._doc_sees(st, p);
    perform public._notify(st.id, 'mention', who || ' te-a menționat într-un comentariu la „' || coalesce(nullif(p.title, ''), 'Fără titlu') || '”', left(body, 300), link, p.event_id);
    told := told || st.id;
  end loop;
  -- the page's author and whoever spoke before in the same discussion
  for st in select sf.* from public.staff sf where sf.active and sf.id <> s.id and not (sf.id = any (told))
      and (sf.id = p.created_by or sf.id in (select c.staff_id from public.doc_comments c where c.page_id = p.id and c.block_id is not distinct from nullif(p_block, '') and c.resolved_at is null)) loop
    continue when not public._doc_sees(st, p);
    perform public._notify(st.id, 'comment', who || ' a comentat la „' || coalesce(nullif(p.title, ''), 'Fără titlu') || '”', left(body, 300), link, p.event_id);
  end loop;
  return jsonb_build_object('ok', true, 'id', cid);
end $$;

-- ---------------------------------------------------------------- rights
revoke execute on function public._doc_plain(text) from public, anon, authenticated;
revoke execute on function public._phase_for(public.events, date) from public, anon, authenticated;
revoke execute on function public._works_on(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._team_tree(uuid) from public, anon, authenticated;
revoke execute on function public._doc_after_save() from public, anon, authenticated;
revoke execute on function public._assign_notify() from public, anon, authenticated;
revoke execute on function public._plan(public.events) from public, anon, authenticated;
grant execute on function public.docs_task_set(text, uuid, text, text, uuid, date, uuid) to anon, authenticated;
grant execute on function public.docs_task_drop(text, uuid, text) to anon, authenticated;
grant execute on function public.docs_links(text, uuid) to anon, authenticated;
grant execute on function public.uan_links(text, text) to anon, authenticated;
grant execute on function public.console_team(text, uuid) to anon, authenticated;
grant execute on function public.console_team_task_add(text, uuid, text, uuid, date) to anon, authenticated;
grant execute on function public.console_my_teams(text) to anon, authenticated;
grant execute on function public.docs_comment(text, uuid, text, text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------- the demo (service role only; run by deliver/demo-start.sql and dev-server --demo after the docs seeds):
-- the production meeting's decisions recorded and its to-dos given to people, the North gates team's decision and a task for a
-- scanner with a link to the map, the production team's page with its lead's tasks, and each contract's delivery step.
-- Adds what is missing; the tasks come back after a demo reset (which clears the plan's own steps).
create or replace function public._uan_links_seed()
returns jsonb language plpgsql security definer set search_path = public as $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027'); e public.events;
  man public.staff; fin public.staff; ops public.staff; bia public.staff; vic public.staff; mar public.staff; geo public.staff;
  nord uuid; prod uuid; meet uuid; gates uuid; mont uuid; cdb uuid; c jsonb; mention text; r record; n int := 0;
begin
  if bp is null or not exists (select 1 from public.doc_pages where event_id = bp and title = 'Ședința din 7 decembrie') then
    return jsonb_build_object('ok', false, 'error', 'run the docs seeds first');
  end if;
  select * into e from public.events where id = bp;
  select * into man from public.staff where pin = '202601'; select * into fin from public.staff where pin = '202602';
  select * into ops from public.staff where pin = '202604'; select * into bia from public.staff where pin = '202605';
  select * into vic from public.staff where name like 'Victor Enache%' order by created_at limit 1;
  select * into mar from public.staff where name like 'Maria Ionescu%' order by created_at limit 1;
  select * into geo from public.staff where name like 'George Neagu%' order by created_at limit 1;
  select id into nord from public.teams where event_id = bp and name = 'Porțile Nord';
  select id into prod from public.teams where event_id = bp and name in ('Producție', 'Producție și site') order by name limit 1;
  select id into meet from public.doc_pages where event_id = bp and title = 'Ședința din 7 decembrie';
  select id into gates from public.doc_pages where event_id = bp and title = 'Instrucțiuni Porțile Nord';
  select id into cdb from public.doc_pages where event_id = bp and title = 'Contracte furnizori' and kind = 'database';

  -- the production area manager leads the production team
  if vic.id is not null and prod is not null then
    insert into public.team_members(team_id, staff_id, lead) values (prod, vic.id, true) on conflict (team_id, staff_id) do update set lead = true;
    update public.team_members set lead = false where team_id = prod and staff_id is distinct from vic.id;
  end if;

  -- the meeting of 7 December: two decisions on record, the to-dos given to people
  if not exists (select 1 from public.doc_pages where id = meet and content @> '[{"t":"decision"}]') then
    select x->>'x' into mention from public.doc_pages p, jsonb_array_elements(p.content) x where p.id = meet and x->>'id' = 'n7';
    c := jsonb_build_array(
      jsonb_build_object('id', 'n1', 't', 'p', 'x', 'Prezenți: Andreea Marin, Bianca Stan, Radu Ionescu, Mihai Dobre, Victor Enache.'),
      jsonb_build_object('id', 'n2', 't', 'h2', 'x', 'Decizii'),
      jsonb_build_object('id', 'n3', 't', 'decision', 'x', 'Furnizorul de scenă rămâne același ca în 2026; contractul se semnează până pe 15 ianuarie.', 'who', man.id),
      jsonb_build_object('id', 'n4', 't', 'decision', 'x', 'Porțile Nord se deschid la 15:30 vinerea, pentru capul de afiș devreme.', 'who', man.id, 'team', nord),
      jsonb_build_object('id', 'n5', 't', 'h2', 'x', 'De făcut'),
      jsonb_build_object('id', 'n6', 't', 'todo', 'c', true, 'x', 'Trimite planul de siguranță actualizat la ISU', 'task', md5('uan-task-n6')::uuid),
      jsonb_build_object('id', 'n7', 't', 'todo', 'x', coalesce(mention, 'Confirmă cu SecurPro 12 oameni în plus la Nord vinerea'), 'task', md5('uan-task-n7')::uuid),
      jsonb_build_object('id', 'n8', 't', 'todo', 'x', 'Bugetul de producție revizuit, înainte de ședința din 14 decembrie', 'task', md5('uan-task-n8')::uuid),
      jsonb_build_object('id', 'n11', 't', 'todo', 'x', 'Planul de montaj trimis furnizorului de scenă', 'task', md5('uan-task-n11')::uuid),
      jsonb_build_object('id', 'n9', 't', 'h2', 'x', 'Planul ediției, acum'),
      jsonb_build_object('id', 'n10', 't', 'live', 'src', 'plan'));
    update public.doc_pages set content = c where id = meet;
    update public.doc_versions v set content = c from public.doc_pages p where p.id = meet and v.page_id = p.id and v.version = p.version;
    update public.doc_decisions set decided_at = now() - interval '5 days' where page_id = meet;
  end if;

  -- the North gates: a decision of the team, a task for a scanner, the way to the map and the shifts
  if gates is not null and not exists (select 1 from public.doc_pages where id = gates and content @> '[{"t":"decision"}]') then
    c := (select content from public.doc_pages where id = gates) || jsonb_build_array(
      jsonb_build_object('id', 'g7', 't', 'h2', 'x', 'Hotărât în echipă'),
      jsonb_build_object('id', 'g8', 't', 'decision', 'x', 'Brățările de rezervă stau la postul N1, nu în cortul de acreditare.', 'who', ops.id),
      jsonb_build_object('id', 'g9', 't', 'todo', 'x', 'Numără brățările de rezervă de la N1 înainte de fiecare tură', 'task', md5('uan-task-g9')::uuid),
      jsonb_build_object('id', 'g10', 't', 'p', 'x', 'Porțile pe hartă: <a href="#/e/beach-please-2027/harta" class="xref">Hartă</a> · turele: <a href="#/e/beach-please-2027/ture" class="xref">Ture</a>'));
    update public.doc_pages set content = c, updated_by = ops.id, updated_name = ops.name where id = gates;
    update public.doc_versions v set content = c from public.doc_pages p where p.id = gates and v.page_id = p.id and v.version = p.version;
    update public.doc_decisions set decided_at = now() - interval '10 days' where page_id = gates;
  end if;

  -- the production team's own page: when the stages go up, what its lead has to do
  if prod is not null and vic.id is not null and not exists (select 1 from public.doc_pages where event_id = bp and title = 'Montajul scenelor') then
    c := jsonb_build_array(
      jsonb_build_object('id', 'm1', 't', 'p', 'x', 'Calendarul montajului pentru Main Stage și Stage B. Contractele sunt în '
        || case when cdb is not null then '<a href="#/docs/' || cdb || '" class="xref">Contracte furnizori</a>' else 'Contracte furnizori' end || '.'),
      jsonb_build_object('id', 'm2', 't', 'decision', 'x', 'Montajul Main Stage începe pe 28 iunie, Stage B pe 1 iulie.', 'who', vic.id),
      jsonb_build_object('id', 'm3', 't', 'h2', 'x', 'De făcut'),
      jsonb_build_object('id', 'm4', 't', 'todo', 'x', 'Livrarea generatoarelor confirmată în scris de Electro Event', 'task', md5('uan-task-m4')::uuid),
      jsonb_build_object('id', 'm5', 't', 'todo', 'x', 'Planul de acces al camioanelor, pe ore', 'task', md5('uan-task-m5')::uuid),
      jsonb_build_object('id', 'm6', 't', 'todo', 'x', 'Inspecția structurilor scenelor, cu ISU', 'task', md5('uan-task-m6')::uuid));
    insert into public.doc_pages(event_id, team_id, title, icon, content, sort, created_by, created_name, created_at, updated_by, updated_name, updated_at)
    values (bp, prod, 'Montajul scenelor', 'stage', c, 0, vic.id, vic.name, now() - interval '4 days', vic.id, vic.name, now() - interval '4 days') returning id into mont;
    insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, started_at, at, note)
    values (mont, 1, 'Montajul scenelor', c, vic.id, vic.name, now() - interval '4 days', now() - interval '4 days', 'creat');
    update public.doc_decisions set decided_at = now() - interval '4 days' where page_id = mont;
  end if;
  select id into mont from public.doc_pages where event_id = bp and title = 'Montajul scenelor';

  -- the tasks behind those lines (again after a reset)
  for r in select * from (values
      ('n6', meet, 'n6', 'Trimite planul de siguranță actualizat la ISU', bia.id, null::uuid, date '2026-12-10', true, man.id, 5),
      ('n7', meet, 'n7', 'Radu confirmă cu SecurPro 12 oameni în plus la Nord vinerea', ops.id, nord, date '2026-12-18', false, man.id, 5),
      ('n8', meet, 'n8', 'Bugetul de producție revizuit, înainte de ședința din 14 decembrie', fin.id, null::uuid, date '2026-12-14', false, man.id, 5),
      ('n11', meet, 'n11', 'Planul de montaj trimis furnizorului de scenă', coalesce(vic.id, man.id), case when vic.id is not null then prod end, date '2027-01-10', false, man.id, 5),
      ('g9', gates, 'g9', 'Numără brățările de rezervă de la N1 înainte de fiecare tură', mar.id, nord, date '2027-07-07', false, ops.id, 10),
      ('m4', mont, 'm4', 'Livrarea generatoarelor confirmată în scris de Electro Event', vic.id, prod, date '2027-06-20', false, vic.id, 4),
      ('m5', mont, 'm5', 'Planul de acces al camioanelor, pe ore', geo.id, prod, date '2027-06-25', false, vic.id, 4),
      ('m6', mont, 'm6', 'Inspecția structurilor scenelor, cu ISU', vic.id, prod, date '2027-07-05', false, vic.id, 4)) as x(k, page, blk, ttl, who, team, due, done, author, ago)
    where x.page is not null and x.who is not null loop
    insert into public.event_steps(id, event_id, title, role, phase, section, due_on, done, done_by, done_at, assignee, team_id, doc_page, doc_block, created_by, created_by_id, created_at)
    select md5('uan-task-' || r.k)::uuid, bp, r.ttl, st.role, public._phase_for(e, r.due), 'plan', r.due, r.done,
      case when r.done then st.name end, case when r.done then now() - interval '4 days' end, st.id, r.team, r.page, r.blk,
      (select name from public.staff where id = r.author), r.author, now() - r.ago * interval '1 day'
    from public.staff st where st.id = r.who
    on conflict (id) do nothing;
    n := n + 1;
  end loop;
  -- the titles read as the lines do
  update public.event_steps es set title = left(public._doc_plain(replace(x->>'x', '>@', '>')), 120)
  from public.doc_pages p, jsonb_array_elements(p.content) x
  where p.id = es.doc_page and es.event_id = bp and x->>'t' = 'todo' and x->>'task' = es.id::text and length(public._doc_plain(x->>'x')) >= 3;

  -- each contract's delivery, from the plan
  if cdb is not null and not exists (select 1 from public.doc_pages where id = cdb and schema @> '[{"id":"dl"}]') then
    update public.doc_pages set schema = schema || '[{"id":"dl","name":"Livrare","type":"step"}]'::jsonb where id = cdb;
  end if;
  if cdb is not null then
    update public.doc_pages set props = props || jsonb_build_object('dl', 'c-' || md5('uan-task-m4')::uuid) where parent_id = cdb and title = 'Generatoare și distribuție' and mont is not null and not props ? 'dl';
    update public.doc_pages set props = props || jsonb_build_object('dl', 'c-' || md5('uan-task-n11')::uuid) where parent_id = cdb and title = 'Main Stage și Stage B' and not props ? 'dl';
    update public.doc_pages set props = props || jsonb_build_object('dl', 'c-' || md5('uan-task-n7')::uuid) where parent_id = cdb and title = 'Pază și control acces' and not props ? 'dl';
  end if;
  return jsonb_build_object('ok', true, 'tasks', n, 'decisions', (select count(*) from public.doc_decisions where event_id = bp and withdrawn_at is null));
end $$;
revoke execute on function public._uan_links_seed() from public, anon, authenticated;
