-- UAN's demo on a database where the New Horizon demo already runs (deliver/demo-start.sql was run before): only UAN's part.
-- Safe to run again: every seed adds only what is missing. Run after migrations 021–041.

-- UAN shows festivals only (021) and its sign-in lists the festival's people by team (041); the owner keeps the PIN
insert into public.settings(key, value) values ('uan_festivals_only', 'on') on conflict (key) do update set value = 'on';
insert into public.settings(key, value) values ('uan_demo_login', 'on') on conflict (key) do update set value = 'on';

do $$ begin
  perform public._showcase_seed();
  perform public._uan_bp2026_seed(1);          -- Beach, Please! 2026, the finished edition sold through EPS (022)
  perform public._uan_docs_seed();
  perform public._uan_docs_seed_more();
  perform public._uan_links_seed();
  perform public._uan_budget_seed();
  perform public._uan_papers_seed();
  perform public._uan_crew_seed();
  perform public._uan_lineup_seed();
  perform public._uan_partners_seed();
  perform public._uan_org_seed();
  perform public._uan_contacts_seed();
  perform public._uan_role_docs_seed();
  perform public._dept_log_backfill(null);
  perform public._uan_changes_seed();
  perform public._uan_show_seed();
end $$;

select (select count(*) from public.teams t join public.events e on e.id = t.event_id where e.slug = 'beach-please-2027' and t.parent_id is null) as departments,
  (select count(*) from public.doc_pages p join public.events e on e.id = p.event_id where e.slug = 'beach-please-2027') as pages,
  (select count(*) from public.budget_lines l join public.events e on e.id = l.event_id where e.slug = 'beach-please-2027') as budget_lines;
