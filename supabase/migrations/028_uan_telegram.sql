-- 028 · UAN on Telegram (12 Dec 2026, local only).
-- People link their Telegram from UAN (a one-time code, t.me/<bot>?start=<code>) and get there what UAN tells them: tasks given
-- to them (with "✓ Gata"), mentions, approvals (with "Aprobă" / "Refuză", decided with their own rights), alerts. A team's lead
-- links the team's group (a code; /leaga <cod> in the group): the group gets the team's new tasks, what gets ticked, the
-- decisions recorded in documents, a morning summary; in it, /sarcini, /saptamana, /decizii, /decizie (also as a reply to the
-- message that holds it), /sarcina. A message that reads like a decision gets an "Înregistrează decizia" button; nothing is
-- recorded without a tap. Every decision is the database's: tg_handle reads Telegram's update and answers through an outbox
-- (telegram_outbox) that the bot (supabase/functions/telegram/bot.js; the local dev server polls Telegram) sends.
-- Pages that are private or marked (money, contracts…) never reach a group.

create table if not exists public.telegram_links (
  staff_id uuid primary key references public.staff(id) on delete cascade,
  tg_user bigint not null unique,
  chat_id bigint not null,
  username text,
  first_name text,
  notify boolean not null default true,
  linked_at timestamptz not null default now()
);
create table if not exists public.telegram_codes (
  code text primary key,
  kind text not null check (kind in ('person', 'group')),
  staff_id uuid references public.staff(id) on delete cascade,
  team_id uuid references public.teams(id) on delete cascade,
  created_by uuid references public.staff(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create table if not exists public.telegram_groups (
  team_id uuid primary key references public.teams(id) on delete cascade,
  chat_id bigint not null unique,
  title text,
  linked_by uuid references public.staff(id) on delete set null,
  linked_name text,
  linked_at timestamptz not null default now()
);
create table if not exists public.telegram_outbox (
  id bigserial primary key,
  chat_id bigint not null,
  text text not null,
  buttons jsonb,
  reply_to bigint,
  kind text,
  ref text,
  created_at timestamptz not null default now(),
  attempts int not null default 0,
  taken_at timestamptz,
  sent_at timestamptz,
  tg_message bigint,
  error text
);
create index if not exists telegram_outbox_open on public.telegram_outbox(id) where sent_at is null;
create table if not exists public.telegram_updates (update_id bigint primary key, at timestamptz not null default now());
create table if not exists public.telegram_pending (
  id bigserial primary key,
  chat_id bigint not null,
  message_id bigint,
  text text not null,
  from_user bigint,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
alter table public.telegram_links enable row level security;
alter table public.telegram_codes enable row level security;
alter table public.telegram_groups enable row level security;
alter table public.telegram_outbox enable row level security;
alter table public.telegram_updates enable row level security;
alter table public.telegram_pending enable row level security;

-- a decision can be recorded in a team's group, not only in a page
alter table public.doc_decisions alter column page_id drop not null;
alter table public.doc_decisions add column if not exists source text not null default 'doc';
alter table public.doc_decisions add column if not exists tg_chat bigint;
alter table public.doc_decisions add column if not exists tg_message bigint;
alter table public.doc_decisions add column if not exists tg_post_after timestamptz;
alter table public.doc_decisions add column if not exists tg_posted_at timestamptz;
create unique index if not exists doc_decisions_tg on public.doc_decisions(tg_chat, tg_message) where source = 'telegram';

-- ---------------------------------------------------------------- helpers
create or replace function public._tg_esc(t text)
returns text language sql immutable as $$ select replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;') $$;
create or replace function public._tg_first(n text)
returns text language sql immutable as $$ select split_part(split_part(coalesce(n, ''), ' ·', 1), ' ', 1) $$;
create or replace function public._tg_today()
returns date language sql stable as $$ select (now() at time zone 'Europe/Bucharest')::date $$;
create or replace function public._tg_day(d date)
returns text language sql immutable as $$
  select extract(day from d)::int || ' ' || (array['ian.', 'feb.', 'mar.', 'apr.', 'mai', 'iun.', 'iul.', 'aug.', 'sept.', 'oct.', 'nov.', 'dec.'])[extract(month from d)::int]
$$;
-- an address in UAN for a button; none while UAN runs on this computer (Telegram refuses such links)
create or replace function public._tg_url(p_path text)
returns text language sql stable security definer set search_path = public as $$
  select case when v is null or v ~ '//(localhost|127\.|0\.0\.0\.0|\[::1\])' or coalesce(p_path, '') = '' then null
    else rtrim(v, '/') || '/' || regexp_replace(p_path, '^#/console(/|$)', '#/') end
  from (select (select value from public.settings where key = 'uan_url') as v) x
$$;
create or replace function public._tg_send(p_chat bigint, p_text text, p_buttons jsonb default null, p_kind text default null, p_ref text default null, p_reply bigint default null)
returns void language sql security definer set search_path = public as $$
  insert into public.telegram_outbox(chat_id, text, buttons, kind, ref, reply_to)
  values (p_chat, left(p_text, 4000), case when jsonb_typeof(p_buttons) = 'array' and jsonb_array_length(p_buttons) > 0 then p_buttons end, p_kind, p_ref, p_reply)
$$;
-- a page that may not reach a group: private, or marked money, contracts, personal…
create or replace function public._tg_restricted(p_page uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select visibility = 'private' or info_class is not null or archived_at is not null from public.doc_pages where id = p_page), false)
$$;
-- the group of a team, or of the nearest team above it that has one
create or replace function public._tg_team_chat(p_team uuid)
returns bigint language sql stable security definer set search_path = public as $$
  with recursive up as (select id, parent_id, 0 as d from public.teams where id = p_team
                        union all select t.id, t.parent_id, up.d + 1 from public.teams t join up on t.id = up.parent_id)
  select g.chat_id from up join public.telegram_groups g on g.team_id = up.id order by up.d limit 1
$$;
-- a short session for acting from Telegram with the person's own rights (the screens' functions check them)
create or replace function public._tg_session(p_staff uuid)
returns text language plpgsql security definer set search_path = public as $$
declare tok text := 'tg-' || md5(random()::text || clock_timestamp()::text || p_staff::text);
begin
  insert into public.staff_sessions(token, staff_id, expires_at) values (tok, p_staff, now() + interval '1 minute');
  return tok;
end $$;
-- a numbered list of steps with a "✓ n" button for each
create or replace function public._tg_list(p_head text, p_ids uuid[], p_empty text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare today date := public._tg_today(); txt text; btn jsonb;
begin
  if coalesce(array_length(p_ids, 1), 0) = 0 then return jsonb_build_object('text', p_head || E'\n' || p_empty); end if;
  select string_agg(k.i || '. ' || public._tg_esc(c.title) || ' — ' || public._tg_esc(public._tg_first(st.name))
      || case when c.due_on < today then ' · <b>întârziat, ' || public._tg_day(c.due_on) || '</b>' when c.due_on is not null then ' · ' || public._tg_day(c.due_on) else '' end,
      E'\n' order by k.i)
    into txt from unnest(p_ids) with ordinality k(id, i) join public.event_steps c on c.id = k.id left join public.staff st on st.id = c.assignee;
  select jsonb_agg(r order by g) into btn from (
    select (k.i - 1) / 5 as g, jsonb_agg(jsonb_build_object('text', '✓ ' || k.i, 'data', 't:' || k.id) order by k.i) as r
    from unnest(p_ids) with ordinality k(id, i) group by (k.i - 1) / 5) z;
  return jsonb_build_object('text', p_head || E'\n' || txt, 'buttons', btn);
end $$;
-- someone of the team: in it or under it, or running the edition
create or replace function public._tg_in_team(s public.staff, p_team uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select s.id is not null and (public._runs_event(s, (select event_id from public.teams where id = p_team))
    or exists (select 1 from public.team_members m where m.staff_id = s.id and m.team_id in (select public._team_tree(p_team))))
$$;
-- a date written as "până pe 7.07" (or 07.07.2027, "până la"), at the end of a task
create or replace function public._tg_due(p_text text)
returns date language plpgsql stable as $$
declare m text[]; y int; d date;
begin
  m := regexp_match(p_text, '(?:până|pana)\s+(?:pe|la)\s+(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?\s*$', 'i');
  if m is null then return null; end if;
  y := coalesce(nullif(m[3], '')::int, extract(year from public._tg_today())::int);
  if y < 100 then y := y + 2000; end if;
  begin d := make_date(y, m[2]::int, m[1]::int); exception when others then return null; end;
  if m[3] is null and d < public._tg_today() then d := (d + interval '1 year')::date; end if;
  return d;
end $$;

-- ---------------------------------------------------------------- what reaches a person: their notifications, with buttons to act
create or replace function public._tg_on_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare l public.telegram_links; btn jsonb := '[]'::jsonb; step uuid; so uuid; url text;
begin
  select * into l from public.telegram_links where staff_id = new.staff_id and notify;
  if l.staff_id is null then return new; end if;
  if new.kind = 'assignment' and new.link is not null then
    if new.link ~ 'plan\?step=c-' then step := substring(new.link from 'step=c-([0-9a-f-]{36})')::uuid;
    elsif new.link ~ '^#/docs/' then
      select id into step from public.event_steps where doc_page::text = substring(new.link from '^#/docs/([0-9a-f-]{36})') and doc_block = substring(new.link from '\?b=(.+)$') limit 1;
    end if;
    if step is not null then btn := jsonb_build_array(jsonb_build_object('text', '✓ Gata', 'data', 't:' || step)); end if;
  elsif new.request_id is not null and new.kind = 'approval' then
    btn := jsonb_build_array(jsonb_build_object('text', 'Aprobă', 'data', 'r:' || new.request_id || ':y'), jsonb_build_object('text', 'Refuză', 'data', 'r:' || new.request_id || ':n'));
  elsif new.request_id is not null and new.kind = 'alert' then
    btn := jsonb_build_array(jsonb_build_object('text', 'Am preluat', 'data', 'r:' || new.request_id || ':y'));
  elsif new.kind = 'approval' and new.link ~ '^#/docs/' then
    select id into so from public.doc_signoffs where page_id::text = substring(new.link from '^#/docs/([0-9a-f-]{36})') and approver = new.staff_id and status = 'open'
      order by created_at desc limit 1;
    if so is not null then btn := jsonb_build_array(jsonb_build_object('text', 'Aprob', 'data', 's:' || so || ':y'), jsonb_build_object('text', 'Nu aprob', 'data', 's:' || so || ':n')); end if;
  end if;
  url := public._tg_url(new.link);
  if url is not null then btn := btn || jsonb_build_array(jsonb_build_object('text', 'Deschide în UAN', 'url', url)); end if;
  perform public._tg_send(l.chat_id, '<b>' || public._tg_esc(new.title) || '</b>' || coalesce(E'\n' || public._tg_esc(new.body), ''),
    case when jsonb_array_length(btn) > 0 then jsonb_build_array(btn) end, 'notify:' || new.kind, new.id::text);
  return new;
end $$;
drop trigger if exists notifications_tg on public.notifications;
create trigger notifications_tg after insert on public.notifications for each row execute function public._tg_on_notify();

-- ---------------------------------------------------------------- what reaches a team's group: its new tasks, what gets ticked, who takes a task over
create or replace function public._tg_on_step()
returns trigger language plpgsql security definer set search_path = public as $$
declare chat bigint; l public.telegram_links; who text; nm text;
begin
  if new.team_id is null then return new; end if;
  if new.doc_page is not null and public._tg_restricted(new.doc_page) then return new; end if;
  chat := public._tg_team_chat(new.team_id);
  if chat is null then return new; end if;
  select name into nm from public.staff where id = new.assignee;
  select * into l from public.telegram_links where staff_id = new.assignee;
  who := case when l.tg_user is not null then '<a href="tg://user?id=' || l.tg_user || '">' || public._tg_esc(public._tg_first(nm)) || '</a>' else public._tg_esc(public._tg_first(nm)) end;
  if tg_op = 'INSERT' and not new.done then
    perform public._tg_send(chat, '<b>Sarcină nouă</b> pentru ' || who || E'\n' || public._tg_esc(new.title) || coalesce(E'\nPână pe ' || public._tg_day(new.due_on), ''),
      jsonb_build_array(jsonb_build_array(jsonb_build_object('text', '✓ Gata', 'data', 't:' || new.id))), 'step:new', new.id::text);
  elsif tg_op = 'UPDATE' and new.done and not old.done then
    perform public._tg_send(chat, '✓ <b>' || public._tg_esc(public._tg_first(new.done_by)) || '</b> a bifat: ' || public._tg_esc(new.title), null, 'step:done', new.id::text);
  elsif tg_op = 'UPDATE' and not new.done and new.assignee is distinct from old.assignee and new.assignee is not null then
    perform public._tg_send(chat, 'Sarcina trece la ' || who || E':\n' || public._tg_esc(new.title),
      jsonb_build_array(jsonb_build_array(jsonb_build_object('text', '✓ Gata', 'data', 't:' || new.id))), 'step:assign', new.id::text);
  end if;
  return new;
end $$;
drop trigger if exists event_steps_tg on public.event_steps;
create trigger event_steps_tg after insert or update of done, assignee on public.event_steps for each row execute function public._tg_on_step();

-- a decision written in a page reaches the group once it has stood for a minute and a half (not while it is being typed)
create or replace function public._tg_decision_mark()
returns trigger language plpgsql as $$
begin
  if new.tg_posted_at is null and (tg_op = 'INSERT' or new.body is distinct from old.body or new.team_id is distinct from old.team_id) then
    new.tg_post_after := now() + interval '90 seconds';
  end if;
  return new;
end $$;
drop trigger if exists doc_decisions_tg on public.doc_decisions;
create trigger doc_decisions_tg before insert or update on public.doc_decisions for each row execute function public._tg_decision_mark();

-- ---------------------------------------------------------------- Telegram's updates
-- a person's private chat with the bot
create or replace function public._tg_private(p_chat bigint, p_from bigint, m jsonb, me public.staff, cmd text, arg text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.telegram_codes; who public.staff; ids uuid[]; x jsonb; today date := public._tg_today();
  help constant text := E'Aici primești ce e al tău din UAN: sarcinile date ție, mențiunile, aprobările.\n/sarcini — sarcinile tale deschise\n/saptamana — ce ai de făcut în 7 zile\n/stop — nu mai primi nimic aici';
begin
  if cmd = 'start' and coalesce(arg, '') <> '' then
    select * into c from public.telegram_codes where code = upper(arg) and kind = 'person' for update;
    if c.code is null or c.used_at is not null or c.expires_at < now() then
      perform public._tg_send(p_chat, 'Codul nu mai e valabil. Cere unul nou din UAN › Notificări › Telegram.', null, 'reply');
      return jsonb_build_object('ok', true);
    end if;
    if exists (select 1 from public.telegram_links where tg_user = p_from and staff_id <> c.staff_id) then
      perform public._tg_send(p_chat, 'Contul acesta de Telegram e legat deja de alt om din UAN. Scrie /stop ca să-l dezlegi, apoi deschide din nou linkul din UAN.', null, 'reply');
      return jsonb_build_object('ok', true);
    end if;
    insert into public.telegram_links(staff_id, tg_user, chat_id, username, first_name)
    values (c.staff_id, p_from, p_chat, m#>>'{from,username}', m#>>'{from,first_name}')
    on conflict (staff_id) do update set tg_user = excluded.tg_user, chat_id = excluded.chat_id, username = excluded.username,
      first_name = excluded.first_name, notify = true, linked_at = now();
    update public.telegram_codes set used_at = now() where code = c.code;
    select * into who from public.staff where id = c.staff_id;
    perform public._audit(who.name, who.role, 'Telegram legat', coalesce('@' || (m#>>'{from,username}'), 'cont Telegram'), 'allowed');
    perform public._tg_send(p_chat, 'Gata, ' || public._tg_esc(public._tg_first(who.name)) || E'.\n' || help, null, 'reply');
    return jsonb_build_object('ok', true, 'linked', who.id);
  end if;
  if me.id is null then
    perform public._tg_send(p_chat, 'Ca să primești aici ce e al tău din UAN, deschide UAN › Notificări › Telegram și apasă „Leagă Telegram”.', null, 'reply');
    return jsonb_build_object('ok', true);
  end if;
  if cmd in ('sarcini', 'saptamana') then
    ids := array(select c2.id from public.event_steps c2 join public.events e on e.id = c2.event_id
      where c2.assignee = me.id and not c2.done and public._sees_event(me, e.id) and coalesce(e.ends_at, e.starts_at) > now()
        and (cmd = 'sarcini' or c2.due_on <= today + 7)
      order by c2.due_on nulls last, c2.created_at limit 10);
    x := public._tg_list(case when cmd = 'sarcini' then '<b>Sarcinile tale deschise</b>' else '<b>În următoarele 7 zile</b>' end, ids, 'Nimic deschis. Bine.');
    perform public._tg_send(p_chat, x->>'text', x->'buttons', 'reply');
  elsif cmd = 'stop' then
    delete from public.telegram_links where staff_id = me.id;
    perform public._audit(me.name, me.role, 'Telegram dezlegat', 'din Telegram', 'allowed');
    perform public._tg_send(p_chat, 'Gata, nu mai primești nimic de la UAN aici. Te poți lega din nou din UAN › Notificări.', null, 'reply');
  else
    perform public._tg_send(p_chat, help, null, 'reply');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- a team's group
create or replace function public._tg_group(p_chat bigint, p_from bigint, m jsonb, me public.staff, cmd text, arg text, txt text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.telegram_groups; c public.telegram_codes; tm public.teams; e public.events; mid bigint := (m->>'message_id')::bigint;
  rep jsonb := m->'reply_to_message'; body text; who public.staff; ids uuid[]; x jsonb; today date := public._tg_today(); due date; sid uuid; n int; lines text;
  help constant text := E'/sarcini — sarcinile deschise ale echipei\n/saptamana — ce urmează în 7 zile\n/decizii — ultimele decizii\n/decizie text — înregistrează o decizie (sau răspunde cu /decizie la mesajul cu ea)\n/sarcina text până pe 20.12 — o sarcină pentru tine (liderul o dă, răspunzând la mesajul cuiva)';
begin
  select * into g from public.telegram_groups where chat_id = p_chat;
  -- linking: /leaga <cod>, or /start <cod> when the bot is added from UAN's link
  if cmd in ('leaga', 'start') and coalesce(arg, '') <> '' then
    select * into c from public.telegram_codes where code = upper(arg) and kind = 'group' for update;
    if c.code is null or c.used_at is not null or c.expires_at < now() then
      perform public._tg_send(p_chat, 'Codul nu mai e valabil. Liderul echipei cere unul nou din UAN, de pe pagina echipei.', null, 'reply', null, mid);
      return jsonb_build_object('ok', true);
    end if;
    if g.team_id is not null and g.team_id <> c.team_id then
      perform public._tg_send(p_chat, 'Grupul e legat deja de echipa ' || public._tg_esc((select name from public.teams where id = g.team_id)) || '. Scrieți /dezleaga întâi.', null, 'reply', null, mid);
      return jsonb_build_object('ok', true);
    end if;
    select * into tm from public.teams where id = c.team_id;
    select * into e from public.events where id = tm.event_id;
    select * into who from public.staff where id = c.created_by;
    delete from public.telegram_groups where team_id = tm.id and chat_id <> p_chat;
    insert into public.telegram_groups(team_id, chat_id, title, linked_by, linked_name) values (tm.id, p_chat, m#>>'{chat,title}', who.id, who.name)
    on conflict (team_id) do update set chat_id = excluded.chat_id, title = excluded.title, linked_by = excluded.linked_by, linked_name = excluded.linked_name, linked_at = now();
    update public.telegram_codes set used_at = now() where code = c.code;
    perform public._audit_ev(who.name, who.role, 'Grup Telegram legat', e.name || ': ' || tm.name || coalesce(' · ' || (m#>>'{chat,title}'), ''), 'allowed', e.id);
    perform public._tg_send(p_chat, 'Gata: grupul e al echipei <b>' || public._tg_esc(tm.name) || '</b> (' || public._tg_esc(e.name) || E').\nAici apar sarcinile noi ale echipei, ce se bifează și deciziile ei, iar dimineața, ce urmează.\n' || help, null, 'reply');
    return jsonb_build_object('ok', true, 'team', tm.id);
  end if;
  if g.team_id is null then
    if cmd is not null then
      perform public._tg_send(p_chat, 'Grupul nu e legat de o echipă din UAN. Liderul echipei îl leagă de pe pagina echipei, cu /leaga și codul primit acolo.', null, 'reply', null, mid);
    end if;
    return jsonb_build_object('ok', true);
  end if;
  select * into tm from public.teams where id = g.team_id;
  select * into e from public.events where id = tm.event_id;

  if cmd = 'sarcini' or cmd = 'saptamana' then
    ids := array(select c2.id from public.event_steps c2 where c2.team_id in (select public._team_tree(tm.id)) and not c2.done
        and (c2.doc_page is null or not public._tg_restricted(c2.doc_page)) and (cmd = 'sarcini' or c2.due_on <= today + 7)
      order by c2.due_on nulls last, c2.created_at limit 10);
    n := (e.starts_at at time zone 'Europe/Bucharest')::date - today;
    x := public._tg_list(case when cmd = 'sarcini' then '<b>Sarcinile deschise · ' || public._tg_esc(tm.name) || '</b>'
        else '<b>Următoarele 7 zile · ' || public._tg_esc(tm.name) || '</b>' || case when n > 0 then E'\nMai sunt ' || n || case when n = 1 then ' zi' else ' zile' end || ' până la ' || public._tg_esc(e.name) || '.' else '' end end,
      ids, 'Nimic deschis.');
    perform public._tg_send(p_chat, x->>'text', x->'buttons', 'reply');
  elsif cmd = 'decizii' then
    select string_agg('• ' || public._tg_esc(d.body) || ' <i>— ' || public._tg_esc(public._tg_first(d.decided_name)) || ', ' || public._tg_day((d.decided_at at time zone 'Europe/Bucharest')::date) || '</i>', E'\n' order by d.decided_at desc)
      into lines from (select d0.* from public.doc_decisions d0 left join public.doc_pages dp on dp.id = d0.page_id
        where d0.team_id in (select public._team_tree(tm.id)) and d0.withdrawn_at is null and (d0.page_id is null or not public._tg_restricted(d0.page_id))
        order by d0.decided_at desc limit 5) d;
    perform public._tg_send(p_chat, '<b>Deciziile echipei ' || public._tg_esc(tm.name) || E'</b>\n' || coalesce(lines, 'Nicio decizie încă.'), null, 'reply');
  elsif cmd = 'decizie' then
    if not public._tg_in_team(me, tm.id) then
      perform public._tg_send(p_chat, 'Leagă-ți contul UAN ca să înregistrezi decizii: UAN › Notificări › Telegram.', null, 'reply', null, mid);
      return jsonb_build_object('ok', true);
    end if;
    body := left(btrim(coalesce(nullif(arg, ''), rep->>'text', '')), 500);
    if length(body) < 3 then
      perform public._tg_send(p_chat, 'Scrie decizia după /decizie, sau răspunde cu /decizie la mesajul care o conține.', null, 'reply', null, mid);
      return jsonb_build_object('ok', true);
    end if;
    -- who decided: the author of the message replied to, when they are in UAN
    select s.* into who from public.telegram_links l join public.staff s on s.id = l.staff_id where l.tg_user = (rep#>>'{from,id}')::bigint;
    insert into public.doc_decisions(page_id, block_id, event_id, team_id, body, decided_by, decided_name, recorded_by, source, tg_chat, tg_message, tg_posted_at)
    values (null, 'tg-' || coalesce((rep->>'message_id')::bigint, mid), e.id, tm.id, body, coalesce(who.id, me.id), coalesce(who.name, me.name), me.id, 'telegram', p_chat,
      coalesce((rep->>'message_id')::bigint, mid), now())
    on conflict (tg_chat, tg_message) where source = 'telegram' do nothing;
    perform public._audit_ev(me.name, me.role, 'Decizie din grupul de Telegram', e.name || ': ' || tm.name || ' · ' || body, 'allowed', e.id);
    perform public._tg_send(p_chat, 'Decizie înregistrată pentru <b>' || public._tg_esc(tm.name) || E'</b>:\n„' || public._tg_esc(body) || E'”\nO găsiți în UAN, pe pagina echipei.', null, 'reply', null, mid);
  elsif cmd = 'sarcina' then
    if not public._tg_in_team(me, tm.id) then
      perform public._tg_send(p_chat, 'Leagă-ți contul UAN ca să adaugi sarcini: UAN › Notificări › Telegram.', null, 'reply', null, mid);
      return jsonb_build_object('ok', true);
    end if;
    due := public._tg_due(arg);
    body := left(btrim(regexp_replace(coalesce(arg, ''), '\s*(?:până|pana)\s+(?:pe|la)\s+\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?\s*$', '', 'i')), 120);
    if length(body) < 3 then
      perform public._tg_send(p_chat, 'Scrie sarcina după /sarcina, de exemplu: /sarcina Lista de rezerve până pe 20.12', null, 'reply', null, mid);
      return jsonb_build_object('ok', true);
    end if;
    -- for whom: the person whose message it answers (only the lead gives tasks to others), else the one who writes
    select s.* into who from public.telegram_links l join public.staff s on s.id = l.staff_id where l.tg_user = (rep#>>'{from,id}')::bigint and s.active;
    if who.id is not null and who.id <> me.id then
      if not (public._runs_event(me, e.id) or public._leads_team(me, tm.id)) then
        perform public._tg_send(p_chat, 'Doar liderul echipei dă sarcini altora. Scrie /sarcina fără să răspunzi la un mesaj ca s-o iei tu.', null, 'reply', null, mid);
        return jsonb_build_object('ok', true);
      end if;
      if not public._tg_in_team(who, tm.id) or not public._works_on(who, e.id) then
        perform public._tg_send(p_chat, public._tg_esc(public._tg_first(who.name)) || ' nu e în echipă.', null, 'reply', null, mid);
        return jsonb_build_object('ok', true);
      end if;
    else
      who := me;
    end if;
    if (select count(*) from public.event_steps where event_id = e.id) >= 200 then
      perform public._tg_send(p_chat, 'Planul ediției are deja 200 de pași.', null, 'reply', null, mid);
      return jsonb_build_object('ok', true);
    end if;
    perform set_config('uan.actor', me.id::text, true);
    insert into public.event_steps(event_id, title, role, phase, section, due_on, assignee, team_id, created_by, created_by_id)
    values (e.id, body, who.role, public._phase_for(e, due), 'plan', due, who.id, tm.id, me.name, me.id) returning id into sid;
    perform public._audit_ev(me.name, me.role, 'Sarcină din grupul de Telegram', e.name || ': ' || tm.name || ' · ' || body || ' → ' || who.name, 'allowed', e.id);
  elsif cmd = 'dezleaga' then
    if not (me.id is not null and (public._runs_event(me, e.id) or public._leads_team(me, tm.id))) then
      perform public._tg_send(p_chat, 'Doar liderul echipei sau cine conduce ediția dezleagă grupul.', null, 'reply', null, mid);
      return jsonb_build_object('ok', true);
    end if;
    delete from public.telegram_groups where chat_id = p_chat;
    perform public._audit_ev(me.name, me.role, 'Grup Telegram dezlegat', e.name || ': ' || tm.name, 'allowed', e.id);
    perform public._tg_send(p_chat, 'Grupul nu mai e legat de echipa ' || public._tg_esc(tm.name) || '.', null, 'reply');
  elsif cmd in ('ajutor', 'help', 'start') then
    perform public._tg_send(p_chat, '<b>' || public._tg_esc(tm.name) || E'</b> · ' || public._tg_esc(e.name) || E'\n' || help, null, 'reply');
  elsif cmd is null and length(txt) >= 8 and public._tg_in_team(me, tm.id)
        and txt ~* '^\s*(am\s+(hotărât|hotarat|decis|stabilit)|decizie\s*:|hotărâre\s*:|hotarare\s*:|rămâne\s+stabilit|ramane\s+stabilit|s-a\s+decis)' then
    -- it reads like a decision: offer to record it, it is recorded only on a tap
    insert into public.telegram_pending(chat_id, message_id, text, from_user) values (p_chat, mid, left(txt, 500), p_from) returning id into n;
    perform public._tg_send(p_chat, 'Înregistrez asta ca decizie a echipei ' || public._tg_esc(tm.name) || '?',
      jsonb_build_array(jsonb_build_array(jsonb_build_object('text', 'Înregistrează decizia', 'data', 'd:' || n))), 'suggest', null, mid);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- a tap on a button: tick a task, decide a request or a page's sign-off, record a decision; with the person's own rights
create or replace function public._tg_callback(cq jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare data text := coalesce(cq->>'data', ''); me public.staff; sess text; r jsonb; st public.event_steps; e public.events; p public.telegram_pending;
  g public.telegram_groups; tm public.teams; who public.staff; ans text; edit jsonb; chat bigint := (cq#>>'{message,chat,id}')::bigint; mid bigint := (cq#>>'{message,message_id}')::bigint;
begin
  select s.* into me from public.telegram_links l join public.staff s on s.id = l.staff_id where l.tg_user = (cq#>>'{from,id}')::bigint and s.active;
  if me.id is null then return jsonb_build_object('ok', true, 'answer', 'Leagă-ți contul UAN întâi: UAN › Notificări › Telegram.', 'alert', true); end if;
  sess := public._tg_session(me.id);
  if data ~ '^t:[0-9a-f-]{36}$' then
    select * into st from public.event_steps where id::text = substr(data, 3);
    if st.id is null then ans := 'Sarcina nu mai e în plan.';
    elsif st.done then ans := 'E deja bifată.';
    else
      select * into e from public.events where id = st.event_id;
      r := public.console_task(sess, e.slug, 'c-' || st.id, true, null);
      ans := case when (r->>'ok')::boolean then 'Bifat.' when r->>'error' = 'event_not_found' then 'Nu lucrezi la această ediție.' else 'Nu poți bifa această sarcină.' end;
    end if;
  elsif data ~ '^r:[0-9a-f-]{36}:[yn]$' then
    r := public.console_request_decide(sess, substr(data, 3, 36)::uuid, right(data, 1) = 'y', null);
    ans := case when not (r->>'ok')::boolean then case r->>'error' when 'request_closed' then 'Cererea a fost deja decisă.' when 'permission_denied' then 'Nu poți decide această cerere.' else 'Nu s-a putut.' end
      when r->>'status' = 'approved' then 'Aprobat și aplicat.' when r->>'status' = 'declined' then 'Refuzat.' when r->>'status' = 'done' then 'Preluat.' else 'Nu s-a putut aplica.' end;
    if (r->>'ok')::boolean then edit := jsonb_build_object('chat_id', chat, 'message_id', mid, 'append', '— ' || ans || ' (' || public._tg_first(me.name) || ')'); end if;
  elsif data ~ '^s:[0-9a-f-]{36}:[yn]$' then
    r := public.docs_signoff_decide(sess, substr(data, 3, 36)::uuid, right(data, 1) = 'y', null);
    ans := case when (r->>'ok')::boolean then case when right(data, 1) = 'y' then 'Aprobat.' else 'Răspuns trimis.' end else 'Nu se mai poate decide.' end;
    if (r->>'ok')::boolean then edit := jsonb_build_object('chat_id', chat, 'message_id', mid, 'append', '— ' || ans || ' (' || public._tg_first(me.name) || ')'); end if;
  elsif data ~ '^d:\d+$' then
    select * into p from public.telegram_pending where id = substr(data, 3)::bigint for update;
    select * into g from public.telegram_groups where chat_id = p.chat_id;
    select * into tm from public.teams where id = g.team_id;
    if p.id is null or g.team_id is null then ans := 'Nu se mai poate înregistra.';
    elsif p.done_at is not null then ans := 'E deja înregistrată.';
    elsif not public._tg_in_team(me, tm.id) then ans := 'Doar cei din echipă înregistrează decizii.';
    else
      select * into e from public.events where id = tm.event_id;
      select s.* into who from public.telegram_links l join public.staff s on s.id = l.staff_id where l.tg_user = p.from_user;
      insert into public.doc_decisions(page_id, block_id, event_id, team_id, body, decided_by, decided_name, recorded_by, source, tg_chat, tg_message, tg_posted_at)
      values (null, 'tg-' || p.message_id, e.id, tm.id, p.text, coalesce(who.id, me.id), coalesce(who.name, me.name), me.id, 'telegram', p.chat_id, p.message_id, now())
      on conflict (tg_chat, tg_message) where source = 'telegram' do nothing;
      update public.telegram_pending set done_at = now() where id = p.id;
      perform public._audit_ev(me.name, me.role, 'Decizie din grupul de Telegram', e.name || ': ' || tm.name || ' · ' || p.text, 'allowed', e.id);
      ans := 'Decizie înregistrată.';
      edit := jsonb_build_object('chat_id', chat, 'message_id', mid, 'text', 'Decizie înregistrată pentru <b>' || public._tg_esc(tm.name) || '</b> de ' || public._tg_esc(public._tg_first(me.name)) || '.');
    end if;
  else
    ans := 'Butonul nu mai e valabil.';
  end if;
  delete from public.staff_sessions where token = sess;
  return jsonb_build_object('ok', true, 'answer', ans, 'edit', edit);
end $$;

-- every update from Telegram, once
create or replace function public.tg_handle(p_update jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid bigint := (p_update->>'update_id')::bigint; m jsonb; chat bigint; from_id bigint; me public.staff; txt text; cmd text; arg text;
begin
  if uid is not null then
    if exists (select 1 from public.telegram_updates where update_id = uid) then return jsonb_build_object('ok', true, 'dup', true); end if;
    insert into public.telegram_updates(update_id) values (uid);
  end if;
  -- the bot taken out of a group: the team has no group any more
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
  -- a group that became a supergroup keeps its team
  if m ? 'migrate_to_chat_id' then
    update public.telegram_groups set chat_id = (m->>'migrate_to_chat_id')::bigint where chat_id = chat;
    return jsonb_build_object('ok', true);
  end if;
  from_id := (m#>>'{from,id}')::bigint;
  select s.* into me from public.telegram_links l join public.staff s on s.id = l.staff_id where l.tg_user = from_id and s.active;
  txt := btrim(coalesce(m->>'text', ''));
  if txt ~ '^/[A-Za-z_]+' then
    cmd := lower(substring(txt from '^/([A-Za-z_]+)'));
    arg := btrim(regexp_replace(txt, '^/\S+\s*', ''));
  end if;
  if m#>>'{chat,type}' = 'private' then return public._tg_private(chat, from_id, m, me, cmd, arg); end if;
  return public._tg_group(chat, from_id, m, me, cmd, arg, txt);
end $$;

-- ---------------------------------------------------------------- the bot's side: the outbox, the clock, its name
create or replace function public.tg_outbox_take(p_limit int default 20)
returns jsonb language sql security definer set search_path = public as $$
  with x as (select id from public.telegram_outbox where sent_at is null and attempts < 5 and (taken_at is null or taken_at < now() - interval '30 seconds')
             order by id limit greatest(1, least(coalesce(p_limit, 20), 100)) for update skip locked),
  u as (update public.telegram_outbox o set taken_at = now(), attempts = o.attempts + 1 from x where o.id = x.id returning o.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'chat_id', chat_id, 'text', text, 'buttons', buttons, 'reply_to', reply_to) order by id), '[]'::jsonb) from u
$$;
create or replace function public.tg_outbox_done(p_id bigint, p_message bigint, p_error text)
returns jsonb language sql security definer set search_path = public as $$
  update public.telegram_outbox set sent_at = case when p_error is null then now() end, tg_message = p_message, error = left(p_error, 300), taken_at = null where id = p_id
  returning jsonb_build_object('ok', true)
$$;
create or replace function public.tg_bot_set(p_username text)
returns jsonb language sql security definer set search_path = public as $$
  insert into public.settings(key, value) values ('telegram_bot', left(coalesce(p_username, ''), 64)) on conflict (key) do update set value = excluded.value
  returning jsonb_build_object('ok', true)
$$;

-- the morning summary: to each team's group what is late or due in 7 days, to each person what is theirs in 3 days
create or replace function public.tg_digest(p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare today date := public._tg_today(); n int := 0; g record; l record; x jsonb; ids uuid[];
begin
  if not p_force and (extract(hour from now() at time zone 'Europe/Bucharest') < 8
      or coalesce((select value from public.settings where key = 'tg_digest_last'), '') = today::text) then
    return jsonb_build_object('ok', true, 'sent', 0);
  end if;
  insert into public.settings(key, value) values ('tg_digest_last', today::text) on conflict (key) do update set value = excluded.value;
  for g in select tg.chat_id, t.id, t.name from public.telegram_groups tg join public.teams t on t.id = tg.team_id loop
    ids := array(select c.id from public.event_steps c where c.team_id in (select public._team_tree(g.id)) and not c.done and c.due_on <= today + 7
      and (c.doc_page is null or not public._tg_restricted(c.doc_page)) order by c.due_on, c.created_at limit 10);
    continue when coalesce(array_length(ids, 1), 0) = 0;
    x := public._tg_list('<b>Bună dimineața, ' || public._tg_esc(g.name) || E'.</b> În următoarele 7 zile:', ids, '');
    perform public._tg_send(g.chat_id, x->>'text', x->'buttons', 'digest', g.id::text);
    n := n + 1;
  end loop;
  for l in select tl.chat_id, s.* from public.telegram_links tl join public.staff s on s.id = tl.staff_id where tl.notify and s.active loop
    ids := array(select c.id from public.event_steps c join public.events e on e.id = c.event_id where c.assignee = l.id and not c.done and c.due_on <= today + 3
      and coalesce(e.ends_at, e.starts_at) > now() order by c.due_on limit 10);
    continue when coalesce(array_length(ids, 1), 0) = 0;
    x := public._tg_list('<b>Bună dimineața.</b> Ale tale, în următoarele 3 zile:', ids, '');
    perform public._tg_send(l.chat_id, x->>'text', x->'buttons', 'digest', l.id::text);
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'sent', n);
end $$;

-- every few seconds: decisions that have stood long enough reach their group; once a day, the summary
create or replace function public.tg_tick()
returns jsonb language plpgsql security definer set search_path = public as $$
declare d record; chat bigint; n int := 0;
begin
  for d in select dd.*, dp.title as page_title from public.doc_decisions dd left join public.doc_pages dp on dp.id = dd.page_id
           where dd.tg_posted_at is null and dd.tg_post_after <= now() for update of dd skip locked loop
    update public.doc_decisions set tg_posted_at = now() where id = d.id;
    continue when d.withdrawn_at is not null or d.team_id is null or d.source = 'telegram' or d.decided_at < now() - interval '1 day'
      or (d.page_id is not null and public._tg_restricted(d.page_id));
    chat := public._tg_team_chat(d.team_id);
    continue when chat is null;
    perform public._tg_send(chat, '<b>Decizie</b> · ' || public._tg_esc((select name from public.teams where id = d.team_id)) || E'\n' || public._tg_esc(d.body)
      || E'\n<i>— ' || public._tg_esc(public._tg_first(d.decided_name)) || coalesce(', în „' || public._tg_esc(d.page_title) || '”', '') || '</i>', null, 'decision', d.id::text);
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'decisions', n, 'digest', public.tg_digest(false));
end $$;

-- ---------------------------------------------------------------- UAN's side: linking, the person's choice, the state
create or replace function public.tg_status(p_session text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; l public.telegram_links;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  select * into l from public.telegram_links where staff_id = s.id;
  return jsonb_build_object('ok', true, 'bot', nullif((select value from public.settings where key = 'telegram_bot'), ''),
    'me', case when l.staff_id is null then null else jsonb_build_object('username', l.username, 'first_name', l.first_name, 'notify', l.notify, 'linked_at', l.linked_at) end,
    'groups', (select coalesce(jsonb_agg(jsonb_build_object('team', t.id, 'name', t.name, 'event', e.name, 'slug', e.slug, 'title', g.title, 'linked_at', g.linked_at, 'by', g.linked_name)
        order by e.starts_at, t.sort), '[]'::jsonb)
      from public.telegram_groups g join public.teams t on t.id = g.team_id join public.events e on e.id = t.event_id
      where public._sees_event(s, e.id) and (public._runs_event(s, e.id) or public._tg_in_team(s, t.id))));
end $$;

create or replace function public.tg_link_code(p_session text, p_team uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; tm public.teams; code text := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 10)); bot text := nullif((select value from public.settings where key = 'telegram_bot'), '');
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if p_team is null then
    delete from public.telegram_codes where staff_id = s.id and kind = 'person' and used_at is null;
    insert into public.telegram_codes(code, kind, staff_id, created_by, expires_at) values (code, 'person', s.id, s.id, now() + interval '15 minutes');
    return jsonb_build_object('ok', true, 'code', code, 'bot', bot, 'expires_at', now() + interval '15 minutes',
      'link', case when bot is not null then 'https://t.me/' || bot || '?start=' || code end);
  end if;
  select * into tm from public.teams where id = p_team;
  if tm.id is null or not public._sees_event(s, tm.event_id) then return public._err('not_found'); end if;
  if not (public._runs_event(s, tm.event_id) or public._leads_team(s, tm.id)) then
    perform public._audit_ev(s.name, s.role, 'Încercare legare grup Telegram', tm.name, 'denied', tm.event_id);
    return public._err('permission_denied');
  end if;
  delete from public.telegram_codes where team_id = tm.id and kind = 'group' and used_at is null;
  insert into public.telegram_codes(code, kind, team_id, created_by, expires_at) values (code, 'group', tm.id, s.id, now() + interval '30 minutes');
  return jsonb_build_object('ok', true, 'code', code, 'bot', bot, 'expires_at', now() + interval '30 minutes',
    'link', case when bot is not null then 'https://t.me/' || bot || '?startgroup=' || code end);
end $$;

create or replace function public.tg_unlink(p_session text, p_team uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff; tm public.teams; g public.telegram_groups;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  if p_team is null then
    delete from public.telegram_links where staff_id = s.id;
    perform public._audit(s.name, s.role, 'Telegram dezlegat', 'din UAN', 'allowed');
    return jsonb_build_object('ok', true);
  end if;
  select * into tm from public.teams where id = p_team;
  if tm.id is null or not public._sees_event(s, tm.event_id) then return public._err('not_found'); end if;
  if not (public._runs_event(s, tm.event_id) or public._leads_team(s, tm.id)) then return public._err('permission_denied'); end if;
  delete from public.telegram_groups where team_id = tm.id returning * into g;
  if g.chat_id is not null then perform public._tg_send(g.chat_id, 'Grupul nu mai e legat de echipa ' || public._tg_esc(tm.name) || ' din UAN.', null, 'unlink'); end if;
  perform public._audit_ev(s.name, s.role, 'Grup Telegram dezlegat', tm.name, 'allowed', tm.event_id);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.tg_notify_set(p_session text, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.staff;
begin
  s := public._staff(p_session);
  if s.id is null then return public._err('not_logged_in'); end if;
  update public.telegram_links set notify = coalesce(p_on, true) where staff_id = s.id;
  if not found then return public._err('not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- the team's page and the edition's screens (redefined from 027): decisions from the group, the group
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
    'telegram', jsonb_build_object('bot', nullif((select value from public.settings where key = 'telegram_bot'), ''),
      'group', (select jsonb_build_object('title', g.title, 'linked_at', g.linked_at, 'by', g.linked_name) from public.telegram_groups g where g.team_id = tm.id),
      'via', (with recursive up as (select id, parent_id, 0 as d from public.teams where id = tm.parent_id
                union all select t.id, t.parent_id, up.d + 1 from public.teams t join up on t.id = up.parent_id)
              select jsonb_build_object('team', t.name, 'title', g.title) from up join public.telegram_groups g on g.team_id = up.id join public.teams t on t.id = up.id order by up.d limit 1)),
    'path', (with recursive up as (select id, parent_id, name, 0 as d from public.teams where id = tm.parent_id
               union all select t.id, t.parent_id, t.name, up.d + 1 from public.teams t join up on t.id = up.parent_id)
             select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by d desc), '[]'::jsonb) from up),
    'subteams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name,
        'members', (select count(distinct m.staff_id) from public.team_members m where m.team_id in (select public._team_tree(t.id))),
        'open', (select count(*) from public.event_steps c where c.event_id = e.id and not c.done and c.team_id in (select public._team_tree(t.id)))) order by t.sort, t.created_at), '[]'::jsonb)
      from public.teams t where t.parent_id = tm.id),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'role', z.role, 'title', z.title, 'lead', z.lead, 'team', z.team_name, 'here', z.here,
        'telegram', exists (select 1 from public.telegram_links l where l.staff_id = z.id),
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
    'decisions', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'body', d.body, 'by', d.decided_name, 'at', d.decided_at, 'team', d.team_id, 'source', d.source,
        'team_name', (select name from public.teams where id = d.team_id), 'page', dp.id, 'page_title', dp.title, 'block', d.block_id) order by d.decided_at desc), '[]'::jsonb)
      from public.doc_decisions d left join public.doc_pages dp on dp.id = d.page_id
      where d.team_id = any (sub) and d.withdrawn_at is null and (d.page_id is null or (dp.archived_at is null and public._doc_sees(s, dp)))),
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('id', dp.id, 'title', dp.title, 'icon', dp.icon, 'kind', dp.kind, 'updated_at', dp.updated_at,
        'updated_by', dp.updated_name, 'team_name', (select name from public.teams where id = dp.team_id)) order by dp.updated_at desc), '[]'::jsonb)
      from public.doc_pages dp where dp.team_id = any (sub) and dp.archived_at is null and not dp.is_template
        and not exists (select 1 from public.doc_pages q where q.id = dp.parent_id and q.kind = 'database') and public._doc_sees(s, dp)),
    'linked', (select coalesce(jsonb_agg(jsonb_build_object('id', dp.id, 'title', dp.title, 'icon', dp.icon, 'kind', dp.kind)), '[]'::jsonb)
      from public.doc_pages dp where dp.archived_at is null and (dp.team_id is null or not (dp.team_id = any (sub)))
        and dp.content::text like '%#/e/' || e.slug || '/echipe/' || tm.id::text || '%' and public._doc_sees(s, dp)));
end $$;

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
    dec as (select d.id, d.body, d.decided_name, d.decided_at, d.team_id, d.page_id, d.block_id, d.source, v.title as page_title
              from public.doc_decisions d join vis v on v.id = d.page_id where d.event_id = e.id and d.withdrawn_at is null
            union all
            select d.id, d.body, d.decided_name, d.decided_at, d.team_id, d.page_id, d.block_id, d.source, null
              from public.doc_decisions d where d.event_id = e.id and d.page_id is null and d.withdrawn_at is null)
  select jsonb_build_object('ok', true,
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title, 'icon', v.icon, 'kind', v.kind, 'team', v.team_id)), '[]'::jsonb) from vis v where v.event_id = e.id),
    'refs', (select coalesce(jsonb_agg(jsonb_build_object('target', r.target, 'id', r.id, 'title', r.title, 'icon', r.icon, 'kind', r.kind)), '[]'::jsonb) from refs r),
    'decisions', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'body', d.body, 'by', d.decided_name, 'at', d.decided_at, 'team', d.team_id, 'source', d.source,
        'team_name', (select name from public.teams where id = d.team_id), 'page', d.page_id, 'page_title', d.page_title, 'block', d.block_id) order by d.decided_at desc), '[]'::jsonb)
      from (select * from dec order by decided_at desc limit 30) d),
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'parent', t.parent_id, 'name', t.name, 'gates', t.gates,
        'leads', (select coalesce(jsonb_agg(st.name order by st.name), '[]'::jsonb) from public.team_members m join public.staff st on st.id = m.staff_id where m.team_id = t.id and m.lead),
        'members', (select count(*) from public.team_members m where m.team_id = t.id), 'mine', exists (select 1 from public.team_members m where m.team_id = t.id and m.staff_id = s.id),
        'telegram', exists (select 1 from public.telegram_groups g where g.team_id = t.id),
        'open', x.open, 'late', x.late, 'next_due', x.next_due,
        'decisions', (select count(*) from dec where dec.team_id in (select public._team_tree(t.id)))) order by t.sort, t.created_at), '[]'::jsonb)
      from public.teams t cross join lateral (select count(*) filter (where not c.done) as open, count(*) filter (where not c.done and c.due_on < today) as late,
          min(c.due_on) filter (where not c.done and c.due_on >= today) as next_due
        from public.event_steps c where c.event_id = e.id and c.team_id in (select public._team_tree(t.id))) x
      where t.event_id = e.id)));
end $$;

-- ---------------------------------------------------------------- rights
revoke execute on function public._tg_esc(text) from public, anon, authenticated;
revoke execute on function public._tg_first(text) from public, anon, authenticated;
revoke execute on function public._tg_today() from public, anon, authenticated;
revoke execute on function public._tg_day(date) from public, anon, authenticated;
revoke execute on function public._tg_url(text) from public, anon, authenticated;
revoke execute on function public._tg_send(bigint, text, jsonb, text, text, bigint) from public, anon, authenticated;
revoke execute on function public._tg_restricted(uuid) from public, anon, authenticated;
revoke execute on function public._tg_team_chat(uuid) from public, anon, authenticated;
revoke execute on function public._tg_session(uuid) from public, anon, authenticated;
revoke execute on function public._tg_list(text, uuid[], text) from public, anon, authenticated;
revoke execute on function public._tg_in_team(public.staff, uuid) from public, anon, authenticated;
revoke execute on function public._tg_due(text) from public, anon, authenticated;
revoke execute on function public._tg_on_notify() from public, anon, authenticated;
revoke execute on function public._tg_on_step() from public, anon, authenticated;
revoke execute on function public._tg_decision_mark() from public, anon, authenticated;
revoke execute on function public._tg_private(bigint, bigint, jsonb, public.staff, text, text) from public, anon, authenticated;
revoke execute on function public._tg_group(bigint, bigint, jsonb, public.staff, text, text, text) from public, anon, authenticated;
revoke execute on function public._tg_callback(jsonb) from public, anon, authenticated;
-- the bot's functions: the service role only (the dev server's bot, an Edge Function later)
revoke execute on function public.tg_handle(jsonb) from public, anon, authenticated;
revoke execute on function public.tg_outbox_take(int) from public, anon, authenticated;
revoke execute on function public.tg_outbox_done(bigint, bigint, text) from public, anon, authenticated;
revoke execute on function public.tg_bot_set(text) from public, anon, authenticated;
revoke execute on function public.tg_digest(boolean) from public, anon, authenticated;
revoke execute on function public.tg_tick() from public, anon, authenticated;
grant execute on function public.tg_handle(jsonb) to service_role;
grant execute on function public.tg_outbox_take(int) to service_role;
grant execute on function public.tg_outbox_done(bigint, bigint, text) to service_role;
grant execute on function public.tg_bot_set(text) to service_role;
grant execute on function public.tg_digest(boolean) to service_role;
grant execute on function public.tg_tick() to service_role;
-- UAN's screens
grant execute on function public.tg_status(text) to anon, authenticated;
grant execute on function public.tg_link_code(text, uuid) to anon, authenticated;
grant execute on function public.tg_unlink(text, uuid) to anon, authenticated;
grant execute on function public.tg_notify_set(text, boolean) to anon, authenticated;
