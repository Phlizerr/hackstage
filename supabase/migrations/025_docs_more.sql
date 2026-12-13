-- 025 · UAN docs, second part: databases, files, sign-off, templates, page style, search.
--   Databases   a page of kind 'database' holds a schema (its properties) and views (table, board, calendar, list, with filter,
--               sort and grouping); its rows are its child pages, each with props. A 'money' property's values are left out for
--               people without the money right, and only they can change them.
--   Files       PDF, Excel, Word, images uploaded to a page, each with its versions (a new upload stacks on the old one); kept in
--               the database for the prototype, at most 8 MB a version.
--   Sign-off    a page's version sent to someone who may approve it; the approved version is recorded, later edits are a draft.
--   Templates   a page marked as a template is offered when creating a page; style: an icon and a cover colour; search finds text
--               inside every page the person may see.
-- docs_tree and docs_page are redefined from 023 with these fields; rows of a database stay out of the tree.

alter table public.doc_pages add column if not exists kind text not null default 'page';
alter table public.doc_pages add column if not exists schema jsonb not null default '[]'::jsonb;
alter table public.doc_pages add column if not exists views jsonb not null default '[]'::jsonb;
alter table public.doc_pages add column if not exists props jsonb not null default '{}'::jsonb;
alter table public.doc_pages add column if not exists cover text;
alter table public.doc_pages add column if not exists is_template boolean not null default false;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'doc_pages_kind_check') then
    alter table public.doc_pages add constraint doc_pages_kind_check check (kind in ('page', 'database'));
  end if;
end $$;

create table if not exists public.doc_files (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.doc_pages(id) on delete cascade,
  name text not null,
  mime text,
  version int not null default 0,
  size int not null default 0,
  created_by uuid references public.staff(id) on delete set null,
  created_name text,
  created_at timestamptz not null default now(),
  updated_name text,
  updated_at timestamptz not null default now()
);
create index if not exists doc_files_page on public.doc_files(page_id);
create table if not exists public.doc_file_versions (
  file_id uuid not null references public.doc_files(id) on delete cascade,
  version int not null,
  name text not null,
  mime text,
  size int not null,
  data bytea not null,
  by_staff uuid references public.staff(id) on delete set null,
  by_name text,
  note text,
  at timestamptz not null default now(),
  primary key (file_id, version),
  constraint doc_file_size check (size <= 8388608)
);

create table if not exists public.doc_signoffs (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.doc_pages(id) on delete cascade,
  version int not null,
  requested_by uuid references public.staff(id) on delete set null,
  requested_name text,
  approver uuid references public.staff(id) on delete set null,
  approver_name text,
  note text,
  status text not null default 'open' check (status in ('open', 'approved', 'declined', 'withdrawn')),
  decision_note text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists doc_signoffs_page on public.doc_signoffs(page_id);
alter table public.doc_files enable row level security;
alter table public.doc_file_versions enable row level security;
alter table public.doc_signoffs enable row level security;

-- ---------------------------------------------------------------- helpers
-- a database's money properties, and a row's props without them for someone without the money right
create or replace function public._doc_money_keys(p_schema jsonb)
returns text[] language sql immutable as $$
  select coalesce(array_agg(x->>'id'), '{}') from jsonb_array_elements(coalesce(p_schema, '[]'::jsonb)) x where x->>'type' = 'money'
$$;
create or replace function public._doc_props_out(s public.staff, p_props jsonb, p_schema jsonb, p_event uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when public._doc_class_ok(s, 'money', p_event) then coalesce(p_props, '{}'::jsonb) else coalesce(p_props, '{}'::jsonb) - public._doc_money_keys(p_schema) end
$$;
-- is the page a row of a database?
create or replace function public._doc_db_of(p public.doc_pages)
returns public.doc_pages language sql stable security definer set search_path = public as $$
  select d from public.doc_pages d where d.id = p.parent_id and d.kind = 'database'
$$;

-- ---------------------------------------------------------------- the tree (as 023, with kind, icon, template; database rows left out)
create or replace function public.docs_tree(p_session text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  return jsonb_build_object('ok', true,
    'pages', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'parent', p.parent_id, 'title', p.title, 'icon', p.icon, 'kind', p.kind, 'template', p.is_template,
        'event', (select e.slug from public.events e where e.id = p.event_id), 'team', p.team_id, 'class', p.info_class, 'private', p.visibility = 'private',
        'updated_at', p.updated_at, 'updated_by', p.updated_name, 'sort', p.sort) order by p.sort, p.created_at), '[]'::jsonb)
      from public.doc_pages p
      where public._doc_sees(s, p) and not exists (select 1 from public.doc_pages d where d.id = p.parent_id and d.kind = 'database')),
    'places', jsonb_build_object(
      'org', s.role in ('owner', 'manager', 'finance'),
      'events', (select coalesce(jsonb_agg(jsonb_build_object('slug', e.slug, 'name', e.name, 'accent', e.accent, 'starts_at', e.starts_at, 'lifecycle', public._lifecycle(e),
          'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.sort, t.name), '[]'::jsonb) from public.teams t
            where t.event_id = e.id and (public._runs_event(s, e.id) or exists (select 1 from public.team_members m where m.team_id = t.id and m.staff_id = s.id))))
          order by e.starts_at desc), '[]'::jsonb)
        from public.events e where public._sees_event(s, e.id) and not e.draft)),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'role', x.role, 'title', x.title) order by x.name), '[]'::jsonb)
      from public.staff x where x.active and (s.role in ('owner', 'finance', 'manager') or x.id = s.id
        or exists (select 1 from public.event_staff a join public.event_staff b on a.event_id = b.event_id where a.staff_id = s.id and b.staff_id = x.id))),
    'inbox', (select coalesce(jsonb_agg(jsonb_build_object('id', so.id, 'page', so.page_id, 'title', p.title, 'version', so.version, 'by', so.requested_name, 'at', so.created_at)
        order by so.created_at), '[]'::jsonb)
      from public.doc_signoffs so join public.doc_pages p on p.id = so.page_id where so.status = 'open' and so.approver = s.id and public._doc_sees(s, p)),
    'money', public._doc_class_ok(s, 'money', null) or exists (select 1 from public.events e where public._runs_event(s, e.id)));
end $$;

-- ---------------------------------------------------------------- one page (as 023, plus style, database, row props, files, sign-off)
create or replace function public.docs_page(p_session text, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; db public.doc_pages;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  db := public._doc_db_of(p);
  insert into public.doc_reads(page_id, staff_id, version, read_at) values (p.id, s.id, p.version, now())
    on conflict (page_id, staff_id) do update set version = excluded.version, read_at = excluded.read_at;
  if p.info_class in ('personal', 'contracts') then
    perform public._audit_ev(s.name, s.role, 'Document deschis', p.title, 'ok', p.event_id);
  end if;
  return jsonb_build_object('ok', true,
    'page', jsonb_build_object('id', p.id, 'parent', p.parent_id, 'title', p.title, 'icon', p.icon, 'cover', p.cover, 'kind', p.kind, 'template', p.is_template,
      'content', p.content, 'version', p.version, 'schema', p.schema, 'views', p.views,
      'props', case when db.id is not null then public._doc_props_out(s, p.props, db.schema, p.event_id) else '{}'::jsonb end,
      'event', (select jsonb_build_object('slug', e.slug, 'name', e.name) from public.events e where e.id = p.event_id),
      'team', (select jsonb_build_object('id', t.id, 'name', t.name) from public.teams t where t.id = p.team_id),
      'visibility', p.visibility, 'members_edit', p.members_edit, 'class', p.info_class,
      'created_by', p.created_name, 'created_at', p.created_at, 'updated_by', p.updated_name, 'updated_at', p.updated_at),
    'db', case when db.id is not null then jsonb_build_object('id', db.id, 'title', db.title, 'schema', db.schema) end,
    'money', public._doc_class_ok(s, 'money', p.event_id),
    'can', jsonb_build_object('edit', public._doc_edits(s, p), 'manage', public._doc_manages(s, p)),
    'shares', (select coalesce(jsonb_agg(jsonb_build_object('id', sh.id, 'can_edit', sh.can_edit, 'role', sh.role,
        'staff', (select jsonb_build_object('id', x.id, 'name', x.name) from public.staff x where x.id = sh.staff_id),
        'team', (select jsonb_build_object('id', t.id, 'name', t.name) from public.teams t where t.id = sh.team_id),
        'blocked', sh.staff_id is not null and not public._doc_class_ok((select x from public.staff x where x.id = sh.staff_id), p.info_class, p.event_id))), '[]'::jsonb)
      from public.doc_shares sh where sh.page_id = p.id),
    'versions', (select coalesce(jsonb_agg(jsonb_build_object('v', v.version, 'by', v.by_name, 'at', v.at, 'note', v.note) order by v.version desc), '[]'::jsonb)
      from (select * from public.doc_versions where page_id = p.id order by version desc limit 60) v),
    'reads', jsonb_build_object('latest', (select count(*) from public.doc_reads r where r.page_id = p.id and r.version = p.version),
      'people', (select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'version', r.version, 'at', r.read_at) order by r.read_at desc), '[]'::jsonb)
        from public.doc_reads r join public.staff x on x.id = r.staff_id where r.page_id = p.id)),
    'comments', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'block', c.block_id, 'by', c.by_name, 'body', c.body, 'at', c.created_at,
        'resolved', c.resolved_at is not null) order by c.created_at), '[]'::jsonb)
      from public.doc_comments c where c.page_id = p.id),
    'children', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'icon', c.icon, 'kind', c.kind) order by c.sort, c.created_at), '[]'::jsonb)
      from public.doc_pages c where c.parent_id = p.id and p.kind = 'page' and public._doc_sees(s, c)),
    'rows', case when p.kind = 'database' then (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'icon', r.icon,
        'props', public._doc_props_out(s, r.props, p.schema, p.event_id), 'updated_at', r.updated_at, 'created_at', r.created_at) order by r.sort, r.created_at), '[]'::jsonb)
      from (select * from public.doc_pages r where r.parent_id = p.id and public._doc_sees(s, r) order by r.sort, r.created_at limit 2000) r) end,
    'files', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size, 'version', f.version,
        'by', f.updated_name, 'at', f.updated_at) order by f.created_at), '[]'::jsonb) from public.doc_files f where f.page_id = p.id),
    'signoff', jsonb_build_object(
      'approved', (select jsonb_build_object('version', so.version, 'by', so.approver_name, 'at', so.decided_at) from public.doc_signoffs so
        where so.page_id = p.id and so.status = 'approved' order by so.decided_at desc limit 1),
      'open', (select jsonb_build_object('id', so.id, 'version', so.version, 'by', so.requested_name, 'approver', so.approver_name, 'note', so.note, 'at', so.created_at,
          'mine', so.approver = s.id) from public.doc_signoffs so where so.page_id = p.id and so.status = 'open' limit 1),
      'last', (select jsonb_build_object('status', so.status, 'by', so.approver_name, 'note', so.decision_note, 'at', so.decided_at) from public.doc_signoffs so
        where so.page_id = p.id and so.status = 'declined' and not exists (select 1 from public.doc_signoffs o where o.page_id = p.id and o.created_at > so.created_at)
        order by so.decided_at desc limit 1),
      -- who may approve: people who manage the page, other than the person asking
      'approvers', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.name), '[]'::jsonb) from public.staff x
        where x.active and x.id <> s.id and public._doc_manages(x, p))));
end $$;

-- ---------------------------------------------------------------- style and templates
create or replace function public.docs_style(p_session text, p_id uuid, p_icon text, p_cover text, p_template boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if not public._doc_edits(s, p) then return public._err('permission_denied'); end if;
  if p_template is distinct from p.is_template and not public._doc_manages(s, p) then return public._err('permission_denied'); end if;
  update public.doc_pages set icon = nullif(left(p_icon, 24), ''), cover = nullif(left(p_cover, 24), ''), is_template = coalesce(p_template, is_template) where id = p.id;
  if p_template is distinct from p.is_template then
    perform public._audit_ev(s.name, s.role, case when p_template then 'Șablon creat' else 'Șablon scos' end, p.title, 'ok', p.event_id);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- databases: the schema and views; rows and their props
create or replace function public.docs_db_set(p_session text, p_id uuid, p_schema jsonb, p_views jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id for update;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if not public._doc_edits(s, p) then return public._err('permission_denied'); end if;
  if jsonb_typeof(p_schema) <> 'array' or jsonb_typeof(p_views) <> 'array' or jsonb_array_length(p_schema) > 40 or jsonb_array_length(p_views) > 12 then return public._err('bad_input'); end if;
  if exists (select 1 from jsonb_array_elements(p_schema) x where coalesce(x->>'id', '') = '' or x->>'type' not in ('text', 'number', 'money', 'select', 'multi', 'date', 'person', 'checkbox', 'url')) then
    return public._err('bad_input');
  end if;
  -- a money property can be added or removed only by someone who sees money
  if public._doc_money_keys(p_schema) is distinct from public._doc_money_keys(p.schema) and not public._doc_class_ok(s, 'money', p.event_id) then
    return public._err('class_not_allowed');
  end if;
  update public.doc_pages set kind = 'database', schema = p_schema, views = p_views, updated_by = s.id, updated_name = s.name, updated_at = now() where id = p.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.docs_props_set(p_session text, p_id uuid, p_props jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; db public.doc_pages; patch jsonb := coalesce(p_props, '{}'::jsonb);
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id for update;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if not public._doc_edits(s, p) then return public._err('permission_denied'); end if;
  db := public._doc_db_of(p);
  if db.id is null or jsonb_typeof(patch) <> 'object' then return public._err('bad_input'); end if;
  -- the row's name comes as _title
  if patch ? '_title' then
    update public.doc_pages set title = left(btrim(coalesce(patch->>'_title', '')), 200) where id = p.id;
    patch := patch - '_title';
  end if;
  -- money values only from someone who sees money; the others' patches leave them as they are
  if not public._doc_class_ok(s, 'money', p.event_id) then patch := patch - public._doc_money_keys(db.schema); end if;
  update public.doc_pages set props = jsonb_strip_nulls(props || patch), updated_by = s.id, updated_name = s.name, updated_at = now() where id = p.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.docs_row_create(p_session text, p_db uuid, p_title text, p_props jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; d public.doc_pages;
begin
  select * into d from public.doc_pages where id = p_db;
  if d.id is null or d.kind <> 'database' then return public._err('not_found'); end if;
  r := public.docs_create(p_session, jsonb_build_object('parent', p_db), p_title, '[]'::jsonb);
  if not (r->>'ok')::boolean then return r; end if;
  if p_props is not null and p_props <> '{}'::jsonb then perform public.docs_props_set(p_session, (r->>'id')::uuid, p_props); end if;
  return r;
end $$;

-- ---------------------------------------------------------------- files: upload a file or its new version; read one
create or replace function public.docs_file_put(p_session text, p_page uuid, p_file uuid, p_name text, p_mime text, p_data text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; f public.doc_files; bin bytea; fid uuid := p_file; nv int;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_page;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if not public._doc_edits(s, p) then return public._err('permission_denied'); end if;
  begin bin := decode(p_data, 'base64'); exception when others then return public._err('bad_input'); end;
  if length(bin) > 8388608 then return public._err('file_too_big'); end if;
  if length(btrim(coalesce(p_name, ''))) = 0 then return public._err('bad_input'); end if;
  if fid is null then
    insert into public.doc_files(page_id, name, mime, created_by, created_name, updated_name) values (p.id, left(p_name, 200), left(p_mime, 120), s.id, s.name, s.name)
    returning id into fid;
  end if;
  select * into f from public.doc_files where id = fid and page_id = p.id for update;
  if f.id is null then return public._err('not_found'); end if;
  nv := f.version + 1;
  insert into public.doc_file_versions(file_id, version, name, mime, size, data, by_staff, by_name, note)
  values (fid, nv, left(p_name, 200), left(p_mime, 120), length(bin), bin, s.id, s.name, nullif(left(p_note, 300), ''));
  update public.doc_files set version = nv, name = left(p_name, 200), mime = left(p_mime, 120), size = length(bin), updated_name = s.name, updated_at = now() where id = fid;
  perform public._audit_ev(s.name, s.role, case when nv = 1 then 'Fișier încărcat' else 'Versiune nouă de fișier' end, p.title || ': ' || left(p_name, 200) || ' · v' || nv, 'ok', p.event_id);
  return jsonb_build_object('ok', true, 'id', fid, 'version', nv);
end $$;

create or replace function public.docs_file(p_session text, p_file uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.staff; f public.doc_files; p public.doc_pages;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into f from public.doc_files where id = p_file;
  select * into p from public.doc_pages where id = f.page_id;
  if f.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  return jsonb_build_object('ok', true, 'file', jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size, 'version', f.version, 'by', f.updated_name, 'at', f.updated_at),
    'can_edit', public._doc_edits(s, p),
    'versions', (select coalesce(jsonb_agg(jsonb_build_object('v', v.version, 'name', v.name, 'size', v.size, 'by', v.by_name, 'at', v.at, 'note', v.note) order by v.version desc), '[]'::jsonb)
      from public.doc_file_versions v where v.file_id = f.id));
end $$;

create or replace function public.docs_file_get(p_session text, p_file uuid, p_version int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; f public.doc_files; p public.doc_pages; v public.doc_file_versions;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into f from public.doc_files where id = p_file;
  select * into p from public.doc_pages where id = f.page_id;
  if f.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  select * into v from public.doc_file_versions where file_id = f.id and version = coalesce(p_version, f.version);
  if v.file_id is null then return public._err('not_found'); end if;
  if p.info_class is not null then perform public._audit_ev(s.name, s.role, 'Fișier deschis', p.title || ': ' || v.name || ' · v' || v.version, 'ok', p.event_id); end if;
  return jsonb_build_object('ok', true, 'name', v.name, 'mime', v.mime, 'version', v.version, 'data', encode(v.data, 'base64'));
end $$;

-- ---------------------------------------------------------------- sign-off: ask someone who manages the page to approve this version
create or replace function public.docs_signoff_request(p_session text, p_id uuid, p_approver uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; p public.doc_pages; a public.staff; sid uuid;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into p from public.doc_pages where id = p_id;
  if p.id is null or not public._doc_sees(s, p) then return public._err('not_found'); end if;
  if not public._doc_edits(s, p) then return public._err('permission_denied'); end if;
  select * into a from public.staff where id = p_approver and active;
  if a.id is null or a.id = s.id or not public._doc_manages(a, p) then return public._err('bad_approver'); end if;
  update public.doc_signoffs set status = 'withdrawn', decided_at = now() where page_id = p.id and status = 'open';
  insert into public.doc_signoffs(page_id, version, requested_by, requested_name, approver, approver_name, note)
  values (p.id, p.version, s.id, s.name, a.id, a.name, nullif(left(btrim(coalesce(p_note, '')), 500), '')) returning id into sid;
  perform public._notify(a.id, 'approval', 'De aprobat: ' || p.title, 'v' || p.version || ' · ' || s.name, '#/docs/' || p.id, p.event_id);
  perform public._audit_ev(s.name, s.role, 'Document trimis spre aprobare', p.title || ': v' || p.version || ' → ' || a.name, 'ok', p.event_id);
  return jsonb_build_object('ok', true, 'id', sid);
end $$;

create or replace function public.docs_signoff_decide(p_session text, p_signoff uuid, p_approve boolean, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; so public.doc_signoffs; p public.doc_pages;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into so from public.doc_signoffs where id = p_signoff for update;
  if so.id is null or so.status <> 'open' then return public._err('not_found'); end if;
  if so.approver <> s.id then return public._err('permission_denied'); end if;
  select * into p from public.doc_pages where id = so.page_id;
  update public.doc_signoffs set status = case when p_approve then 'approved' else 'declined' end, decision_note = nullif(left(btrim(coalesce(p_note, '')), 500), ''),
    decided_at = now() where id = so.id;
  perform public._notify(so.requested_by, 'decided', case when p_approve then 'Aprobat: ' else 'Neaprobat: ' end || p.title, 'v' || so.version || ' · ' || s.name, '#/docs/' || p.id, p.event_id);
  perform public._audit_ev(s.name, s.role, case when p_approve then 'Document aprobat' else 'Document neaprobat' end, p.title || ': v' || so.version, 'ok', p.event_id);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- search inside every page the person may see
create or replace function public.docs_search(p_session text, p_q text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.staff; q text := lower(btrim(coalesce(p_q, '')));
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if length(q) < 2 then return jsonb_build_object('ok', true, 'hits', '[]'::jsonb); end if;
  return jsonb_build_object('ok', true, 'hits', (select coalesce(jsonb_agg(h), '[]'::jsonb) from (
    select jsonb_build_object('id', p.id, 'title', p.title, 'icon', p.icon, 'event', (select e.name from public.events e where e.id = p.event_id),
      'in_title', position(q in lower(p.title)) > 0,
      -- the block text around the first hit
      'snippet', (select left(regexp_replace(b->>'x', '<[^>]+>', '', 'g'), 220) from jsonb_array_elements(p.content) b
        where position(q in lower(regexp_replace(coalesce(b->>'x', '') || ' ' || coalesce(b->>'rows', ''), '<[^>]+>', '', 'g'))) > 0 limit 1)) h
    from public.doc_pages p
    where public._doc_sees(s, p) and (position(q in lower(p.title)) > 0 or position(q in lower(p.content::text)) > 0 or position(q in lower(p.props::text)) > 0)
    order by position(q in lower(p.title)) > 0 desc, p.updated_at desc limit 30) x));
end $$;

revoke execute on function public._doc_money_keys(jsonb), public._doc_props_out(public.staff, jsonb, jsonb, uuid), public._doc_db_of(public.doc_pages)
  from public, anon, authenticated;
revoke execute on function public.docs_style(text, uuid, text, text, boolean), public.docs_db_set(text, uuid, jsonb, jsonb), public.docs_props_set(text, uuid, jsonb),
  public.docs_row_create(text, uuid, text, jsonb), public.docs_file_put(text, uuid, uuid, text, text, text, text), public.docs_file(text, uuid),
  public.docs_file_get(text, uuid, int), public.docs_signoff_request(text, uuid, uuid, text), public.docs_signoff_decide(text, uuid, boolean, text),
  public.docs_search(text, text) from public;
grant execute on function public.docs_style(text, uuid, text, text, boolean), public.docs_db_set(text, uuid, jsonb, jsonb), public.docs_props_set(text, uuid, jsonb),
  public.docs_row_create(text, uuid, text, jsonb), public.docs_file_put(text, uuid, uuid, text, text, text, text), public.docs_file(text, uuid),
  public.docs_file_get(text, uuid, int), public.docs_signoff_request(text, uuid, uuid, text), public.docs_signoff_decide(text, uuid, boolean, text),
  public.docs_search(text, text) to anon, authenticated;
