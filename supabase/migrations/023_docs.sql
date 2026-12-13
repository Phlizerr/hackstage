-- 023 · UAN docs: the team's pages, in place of Word, Excel and PDF files passed around.
-- A page lives in one place: the organization (event_id null), an edition, or a team of an edition; pages nest (parent_id).
-- Its content is a list of blocks (paragraphs, headings, lists, to-dos, toggles, quotes, callouts, code, tables, dividers),
-- saved as jsonb. Every save keeps a version (a person's saves within 10 minutes are one version), so anyone who sees the
-- page can compare versions and restore one. Who sees a page:
--   visibility 'scope'   everyone in its place (the organization's staff; the edition's team; the team's members), plus shares
--   visibility 'private' its author and the people, teams or roles it is shared with
--   info_class           money, personal, contracts, safety or commercial: only people with that right see it, whatever the
--                        sharing says (the owner always); the database leaves the page out, so the tree, search and exports agree
-- Editing: the owner, the author, whoever runs the edition, a team's lead, a share with edit, and (members_edit) everyone who sees it
-- in its place. Comments sit on a block; opening a page records that the person read that version.

create table if not exists public.doc_pages (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references public.doc_pages(id) on delete cascade,
  event_id uuid references public.events(id) on delete cascade,
  team_id uuid references public.teams(id) on delete cascade,
  title text not null default '',
  icon text,
  content jsonb not null default '[]'::jsonb,
  visibility text not null default 'scope' check (visibility in ('scope', 'private')),
  members_edit boolean not null default true,
  info_class text check (info_class in ('money', 'personal', 'contracts', 'safety', 'commercial')),
  version int not null default 1,
  sort int not null default 0,
  created_by uuid references public.staff(id) on delete set null,
  created_name text,
  created_at timestamptz not null default now(),
  updated_by uuid references public.staff(id) on delete set null,
  updated_name text,
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  constraint doc_content_size check (pg_column_size(content) < 1000000)
);
create index if not exists doc_pages_parent on public.doc_pages(parent_id);
create index if not exists doc_pages_event on public.doc_pages(event_id);

create table if not exists public.doc_versions (
  page_id uuid not null references public.doc_pages(id) on delete cascade,
  version int not null,
  title text not null,
  content jsonb not null,
  by_staff uuid references public.staff(id) on delete set null,
  by_name text,
  started_at timestamptz not null default now(),
  at timestamptz not null default now(),
  note text,
  primary key (page_id, version)
);

create table if not exists public.doc_shares (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.doc_pages(id) on delete cascade,
  staff_id uuid references public.staff(id) on delete cascade,
  team_id uuid references public.teams(id) on delete cascade,
  role text check (role in ('owner', 'manager', 'finance', 'ops', 'gate')),
  can_edit boolean not null default false,
  constraint doc_share_one check (num_nonnulls(staff_id, team_id, role) = 1)
);
create index if not exists doc_shares_page on public.doc_shares(page_id);

create table if not exists public.doc_comments (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.doc_pages(id) on delete cascade,
  block_id text,
  staff_id uuid references public.staff(id) on delete set null,
  by_name text,
  body text not null check (length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text
);
create index if not exists doc_comments_page on public.doc_comments(page_id);

create table if not exists public.doc_reads (
  page_id uuid not null references public.doc_pages(id) on delete cascade,
  staff_id uuid not null references public.staff(id) on delete cascade,
  version int not null,
  read_at timestamptz not null default now(),
  primary key (page_id, staff_id)
);

alter table public.doc_pages enable row level security;
alter table public.doc_versions enable row level security;
alter table public.doc_shares enable row level security;
alter table public.doc_comments enable row level security;
alter table public.doc_reads enable row level security;

-- ---------------------------------------------------------------- rights
-- the information classes: who may see a page that holds them
create or replace function public._doc_class_ok(s public.staff, p_class text, p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and (p_class is null or s.role = 'owner'
    or (p_class in ('money', 'contracts', 'commercial') and (s.role = 'finance' or (p_event is not null and public._runs_event(s, p_event))))
    or (p_class in ('personal', 'safety') and p_event is not null and (public._runs_event(s, p_event) or (s.role = 'ops' and public._sees_event(s, p_event))))
    or (p_class = 'personal' and p_event is null and s.role = 'manager'))
$$;

-- is the person in the page's place (organization, edition, team)?
create or replace function public._doc_in_scope(s public.staff, p public.doc_pages)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and case
    when p.team_id is not null then public._runs_event(s, p.event_id)
      or exists (select 1 from public.team_members m where m.team_id = p.team_id and m.staff_id = s.id)
    when p.event_id is not null then public._sees_event(s, p.event_id)
    else true end
$$;

create or replace function public._doc_shared(s public.staff, p uuid, p_edit boolean)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.doc_shares sh where sh.page_id = p and (not p_edit or sh.can_edit)
    and (sh.staff_id = s.id or sh.role = s.role
      or exists (select 1 from public.team_members m where m.team_id = sh.team_id and m.staff_id = s.id)))
$$;

create or replace function public._doc_sees(s public.staff, p public.doc_pages)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and p.archived_at is null and public._doc_class_ok(s, p.info_class, p.event_id)
    and (p.event_id is null or public._uan_shows(p.event_id))
    and (s.role = 'owner' or p.created_by = s.id
      or (p.visibility = 'scope' and public._doc_in_scope(s, p))
      or public._doc_shared(s, p.id, false))
$$;

create or replace function public._doc_edits(s public.staff, p public.doc_pages)
returns boolean language sql stable security definer set search_path = public as $$
  select public._doc_sees(s, p) and (s.role = 'owner' or p.created_by = s.id
    or (p.event_id is not null and public._runs_event(s, p.event_id))
    or (p.team_id is not null and exists (select 1 from public.team_members m where m.team_id = p.team_id and m.staff_id = s.id and m.lead))
    or public._doc_shared(s, p.id, true)
    or (p.members_edit and p.visibility = 'scope' and public._doc_in_scope(s, p)))
$$;

-- who may change sharing, the class, move or archive: the author, the owner, whoever runs the edition
create or replace function public._doc_manages(s public.staff, p public.doc_pages)
returns boolean language sql stable security definer set search_path = public as $$
  select public._doc_sees(s, p) and (s.role = 'owner' or p.created_by = s.id or (p.event_id is not null and public._runs_event(s, p.event_id)))
$$;

-- ---------------------------------------------------------------- the tree: every page the person sees, and where they may create
create or replace function public.docs_tree(p_session text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  return jsonb_build_object('ok', true,
    'pages', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'parent', p.parent_id, 'title', p.title, 'icon', p.icon,
        'event', (select e.slug from public.events e where e.id = p.event_id), 'team', p.team_id, 'class', p.info_class, 'private', p.visibility = 'private',
        'updated_at', p.updated_at, 'updated_by', p.updated_name, 'sort', p.sort) order by p.sort, p.created_at), '[]'::jsonb)
      from public.doc_pages p where public._doc_sees(s, p)),
    'places', jsonb_build_object(
      'org', s.role in ('owner', 'manager', 'finance'),
      'events', (select coalesce(jsonb_agg(jsonb_build_object('slug', e.slug, 'name', e.name, 'accent', e.accent,
          'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.sort, t.name), '[]'::jsonb) from public.teams t
            where t.event_id = e.id and (public._runs_event(s, e.id) or exists (select 1 from public.team_members m where m.team_id = t.id and m.staff_id = s.id))))
          order by e.starts_at), '[]'::jsonb)
        from public.events e where public._sees_event(s, e.id) and not e.draft)),
    -- for mentions and sharing: names and roles of the people the person works with (no contact details)
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'role', x.role, 'title', x.title) order by x.name), '[]'::jsonb)
      from public.staff x where x.active and (s.role in ('owner', 'finance', 'manager') or x.id = s.id
        or exists (select 1 from public.event_staff a join public.event_staff b on a.event_id = b.event_id where a.staff_id = s.id and b.staff_id = x.id))));
end $$;

-- ---------------------------------------------------------------- one page
create or replace function public.docs_page(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  insert into public.doc_reads(page_id, staff_id, version, read_at) values (p.id, s.id, p.version, now())
    on conflict (page_id, staff_id) do update set version = excluded.version, read_at = excluded.read_at;
  if p.info_class in ('personal', 'contracts') then
    perform public._audit_ev(s.name, s.role, 'Document deschis', p.title, 'ok', p.event_id);
  end if;
  return jsonb_build_object('ok', true,
    'page', jsonb_build_object('id', p.id, 'parent', p.parent_id, 'title', p.title, 'icon', p.icon, 'content', p.content, 'version', p.version,
      'event', (select jsonb_build_object('slug', e.slug, 'name', e.name) from public.events e where e.id = p.event_id),
      'team', (select jsonb_build_object('id', t.id, 'name', t.name) from public.teams t where t.id = p.team_id),
      'visibility', p.visibility, 'members_edit', p.members_edit, 'class', p.info_class,
      'created_by', p.created_name, 'created_at', p.created_at, 'updated_by', p.updated_name, 'updated_at', p.updated_at),
    'can', jsonb_build_object('edit', public._doc_edits(s, p), 'manage', public._doc_manages(s, p)),
    'shares', (select coalesce(jsonb_agg(jsonb_build_object('id', sh.id, 'can_edit', sh.can_edit, 'role', sh.role,
        'staff', (select jsonb_build_object('id', x.id, 'name', x.name) from public.staff x where x.id = sh.staff_id),
        'team', (select jsonb_build_object('id', t.id, 'name', t.name) from public.teams t where t.id = sh.team_id),
        -- a share that the page's class keeps out: say so, so the author knows the person won't see it
        'blocked', sh.staff_id is not null and not public._doc_class_ok((select x from public.staff x where x.id = sh.staff_id), p.info_class, p.event_id))), '[]'::jsonb)
      from public.doc_shares sh where sh.page_id = p.id),
    'versions', (select coalesce(jsonb_agg(jsonb_build_object('v', v.version, 'by', v.by_name, 'at', v.at, 'note', v.note) order by v.version desc), '[]'::jsonb)
      from (select * from public.doc_versions where page_id = p.id order by version desc limit 60) v),
    'reads', jsonb_build_object('latest', (select count(*) from public.doc_reads r where r.page_id = p.id and r.version = p.version),
      'any', (select count(*) from public.doc_reads r where r.page_id = p.id),
      'people', (select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'version', r.version, 'at', r.read_at) order by r.read_at desc), '[]'::jsonb)
        from public.doc_reads r join public.staff x on x.id = r.staff_id where r.page_id = p.id)),
    'comments', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'block', c.block_id, 'by', c.by_name, 'body', c.body, 'at', c.created_at,
        'resolved', c.resolved_at is not null) order by c.created_at), '[]'::jsonb)
      from public.doc_comments c where c.page_id = p.id),
    'children', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'icon', c.icon) order by c.sort, c.created_at), '[]'::jsonb)
      from public.doc_pages c where c.parent_id = p.id and public._doc_sees(s, c)));
end $$;

-- ---------------------------------------------------------------- create, save, restore, archive
create or replace function public.docs_create(p_session text, p_place jsonb, p_title text, p_content jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; par public.doc_pages; ev uuid; tm uuid; nid uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if jsonb_typeof(coalesce(p_content, '[]'::jsonb)) <> 'array' then return public._err('bad_input'); end if;
  if nullif(p_place->>'parent', '') is not null then
    select * into par from public.doc_pages where id = (p_place->>'parent')::uuid;
    if par.id is null or not public._doc_edits(s, par) then return public._err('permission_denied'); end if;
    ev := par.event_id; tm := par.team_id;
  else
    ev := (select e.id from public.events e where e.slug = p_place->>'event');
    tm := nullif(p_place->>'team', '')::uuid;
    if tm is not null then
      if not exists (select 1 from public.teams t where t.id = tm and t.event_id = ev) then return public._err('bad_input'); end if;
      if not (public._runs_event(s, ev) or exists (select 1 from public.team_members m where m.team_id = tm and m.staff_id = s.id)) then return public._err('permission_denied'); end if;
    elsif ev is not null then
      if not public._sees_event(s, ev) then return public._err('permission_denied'); end if;
    elsif p_place->>'event' is not null then
      return public._err('event_not_found');
    elsif s.role not in ('owner', 'manager', 'finance') then
      return public._err('permission_denied');
    end if;
  end if;
  insert into public.doc_pages(parent_id, event_id, team_id, title, content, visibility, info_class, created_by, created_name, updated_by, updated_name, sort)
  values (par.id, ev, tm, left(coalesce(nullif(btrim(p_title), ''), ''), 200), coalesce(p_content, '[]'::jsonb), coalesce(par.visibility, 'scope'), par.info_class,
    s.id, s.name, s.id, s.name, coalesce((select max(sort) + 1 from public.doc_pages where parent_id is not distinct from par.id and event_id is not distinct from ev), 0))
  returning doc_pages.id into nid;
  insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, note)
  select nid, 1, d.title, d.content, s.id, s.name, 'creat' from public.doc_pages d where d.id = nid;
  -- a sub-page inherits its parent's sharing
  if par.id is not null then
    insert into public.doc_shares(page_id, staff_id, team_id, role, can_edit) select nid, sh.staff_id, sh.team_id, sh.role, sh.can_edit from public.doc_shares sh where sh.page_id = par.id;
  end if;
  perform public._audit_ev(s.name, s.role, 'Document creat', left(coalesce(nullif(btrim(p_title), ''), '—'), 200), 'ok', ev);
  return jsonb_build_object('ok', true, 'id', nid);
end $$;

create or replace function public.docs_save(p_session text, p_id uuid, p_base int, p_title text, p_icon text, p_content jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; lv public.doc_versions; nv int;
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
  if p.title = left(coalesce(p_title, ''), 200) and p.icon is not distinct from nullif(p_icon, '') and p.content = p_content then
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
  update public.doc_pages set title = left(coalesce(p_title, ''), 200), icon = nullif(left(p_icon, 8), ''), content = p_content, version = nv,
    updated_by = s.id, updated_name = s.name, updated_at = now() where id = p.id;
  return jsonb_build_object('ok', true, 'version', nv);
end $$;

create or replace function public.docs_version(p_session text, p_id uuid, p_version int)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; v public.doc_versions;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  select * into v from public.doc_versions where page_id = p.id and version = p_version;
  if v.page_id is null then return public._err('not_found'); end if;
  return jsonb_build_object('ok', true, 'version', v.version, 'title', v.title, 'content', v.content, 'by', v.by_name, 'at', v.at);
end $$;

create or replace function public.docs_restore(p_session text, p_id uuid, p_version int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; v public.doc_versions; nv int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id for update;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if not public._doc_edits(s, p) then return public._err('permission_denied'); end if;
  select * into v from public.doc_versions where page_id = p.id and version = p_version;
  if v.page_id is null then return public._err('not_found'); end if;
  nv := p.version + 1;
  insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, note) values (p.id, nv, v.title, v.content, s.id, s.name, 'restaurat din v' || v.version);
  update public.doc_pages set title = v.title, content = v.content, version = nv, updated_by = s.id, updated_name = s.name, updated_at = now() where id = p.id;
  perform public._audit_ev(s.name, s.role, 'Document restaurat', p.title || ': v' || v.version || ' → v' || nv, 'ok', p.event_id);
  return jsonb_build_object('ok', true, 'version', nv);
end $$;

create or replace function public.docs_archive(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if not public._doc_manages(s, p) then return public._err('permission_denied'); end if;
  -- the page and the pages under it leave the tree; versions stay
  with recursive sub as (select id from public.doc_pages where id = p.id union all select c.id from public.doc_pages c join sub on c.parent_id = sub.id)
  update public.doc_pages set archived_at = now() where id in (select id from sub) and archived_at is null;
  perform public._audit_ev(s.name, s.role, 'Document arhivat', p.title, 'ok', p.event_id);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- sharing and the information class
-- p_shares: [{staff | team | role, edit}]; replaces the list
create or replace function public.docs_share(p_session text, p_id uuid, p_visibility text, p_members_edit boolean, p_class text, p_shares jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; x jsonb; cls text := nullif(p_class, '');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id for update;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if not public._doc_manages(s, p) then return public._err('permission_denied'); end if;
  if p_visibility not in ('scope', 'private') or (cls is not null and cls not in ('money', 'personal', 'contracts', 'safety', 'commercial')) then return public._err('bad_input'); end if;
  -- nobody can mark a page with a class they can't see themselves
  if not public._doc_class_ok(s, cls, p.event_id) then return public._err('class_not_allowed'); end if;
  delete from public.doc_shares where page_id = p.id;
  for x in select * from jsonb_array_elements(coalesce(p_shares, '[]'::jsonb)) loop
    insert into public.doc_shares(page_id, staff_id, team_id, role, can_edit)
    values (p.id, nullif(x->>'staff', '')::uuid, nullif(x->>'team', '')::uuid, nullif(x->>'role', ''), coalesce((x->>'edit')::boolean, false));
  end loop;
  update public.doc_pages set visibility = p_visibility, members_edit = coalesce(p_members_edit, true), info_class = cls where id = p.id;
  perform public._audit_ev(s.name, s.role, 'Acces document schimbat',
    p.title || ': ' || case p_visibility when 'private' then 'privat' else 'tot locul' end || coalesce(' · ' || cls, '') || ' · ' || jsonb_array_length(coalesce(p_shares, '[]'::jsonb)) || ' partajări',
    'ok', p.event_id);
  return jsonb_build_object('ok', true);
exception when foreign_key_violation or check_violation or invalid_text_representation then
  return public._err('bad_input');
end $$;

-- ---------------------------------------------------------------- comments, and exports on the record
create or replace function public.docs_comment(p_session text, p_id uuid, p_block text, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; cid uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if length(btrim(coalesce(p_body, ''))) = 0 then return public._err('bad_input'); end if;
  insert into public.doc_comments(page_id, block_id, staff_id, by_name, body) values (p.id, nullif(p_block, ''), s.id, s.name, left(btrim(p_body), 2000)) returning id into cid;
  return jsonb_build_object('ok', true, 'id', cid);
end $$;

create or replace function public.docs_comment_resolve(p_session text, p_comment uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; c public.doc_comments;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into c from public.doc_comments where id = p_comment;
  select * into p from public.doc_pages where id = c.page_id;
  if c.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if not (c.staff_id = s.id or public._doc_edits(s, p)) then return public._err('permission_denied'); end if;
  update public.doc_comments set resolved_at = now(), resolved_by = s.name where id = c.id and resolved_at is null;
  return jsonb_build_object('ok', true);
end $$;

-- an export leaves the platform: write it down (the file itself is built in the browser from what the person sees)
create or replace function public.docs_export_log(p_session text, p_id uuid, p_format text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  perform public._audit_ev(s.name, s.role, 'Document exportat', p.title || ' · ' || left(coalesce(p_format, ''), 10) || ' · v' || p.version, 'ok', p.event_id);
  return jsonb_build_object('ok', true);
end $$;

revoke execute on function public._doc_class_ok(public.staff, text, uuid), public._doc_in_scope(public.staff, public.doc_pages),
  public._doc_shared(public.staff, uuid, boolean), public._doc_sees(public.staff, public.doc_pages), public._doc_edits(public.staff, public.doc_pages),
  public._doc_manages(public.staff, public.doc_pages) from public, anon, authenticated;
revoke execute on function public.docs_tree(text), public.docs_page(text, uuid), public.docs_create(text, jsonb, text, jsonb),
  public.docs_save(text, uuid, int, text, text, jsonb), public.docs_version(text, uuid, int), public.docs_restore(text, uuid, int),
  public.docs_archive(text, uuid), public.docs_share(text, uuid, text, boolean, text, jsonb), public.docs_comment(text, uuid, text, text),
  public.docs_comment_resolve(text, uuid), public.docs_export_log(text, uuid, text) from public;
grant execute on function public.docs_tree(text), public.docs_page(text, uuid), public.docs_create(text, jsonb, text, jsonb),
  public.docs_save(text, uuid, int, text, text, jsonb), public.docs_version(text, uuid, int), public.docs_restore(text, uuid, int),
  public.docs_archive(text, uuid), public.docs_share(text, uuid, text, boolean, text, jsonb), public.docs_comment(text, uuid, text, text),
  public.docs_comment_resolve(text, uuid), public.docs_export_log(text, uuid, text) to anon, authenticated;
