-- New Horizon · pornește piața demo (fani simulați)
-- Ce face:
--   1. activează pg_cron (programatorul de sarcini din Supabase);
--   2. pune datele de prezentare (migrarea 018): echipa cu nume complete, seara de Halloween trecută (de la vânzare la decont),
--      planuri în lucru, acreditări, o aprobare care așteaptă și istoricul din jurnal; adaugă doar ce lipsește;
--   3. creează datele demo: vânzările de la începutul vânzării, revânzările din ultimele ore, anunțuri și cereri deschise,
--      invitațiile de la Beach, Please! (mult sub bugetul de invitații, deci oamenii reali sunt invitați în continuare);
--   4. pune vânzarea la ora fixă (migrarea 019): Closing Party se pune în vânzare la fiecare 10 minute, cu 10.000 de fani
--      simulați în sala de așteptare, și valurile de preț ale vânzărilor de un an;
--   5. programează o mișcare de piață la fiecare 30 de secunde (mai rar noaptea). Fanilor reali li se răspunde în câteva minute.
-- Totul e marcat: tokenuri „demo-fan-…”, conturi „…@demo.example”. Datele reale nu sunt atinse.
-- Pauză: din consolă (Panou → Oprește activitatea demo). Ștergere completă: demo-clear.sql.
-- Necesită migrația 009. Se poate rula de mai multe ori: a doua oară doar repornește activitatea.
-- Rulează în Supabase → SQL Editor → New query → Run.

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

-- the showcase (migration 018): the team with full names, the past Halloween night from sale to settlement, plans in
-- progress, accreditations, an approval that waits and the audit history; it adds only what is missing
do $$ begin
  if to_regprocedure('public._showcase_seed()') is not null then perform public._showcase_seed(); end if;
end $$;

-- UAN (migration 021): the organizer workspace shows festivals only
insert into public.settings(key, value) values ('uan_festivals_only', 'on') on conflict (key) do update set value = 'on';
-- UAN's sign-in lists the festival's people by team, one tap each (migration 041); the owner keeps the PIN
insert into public.settings(key, value) values ('uan_demo_login', 'on') on conflict (key) do update set value = 'on';

-- UAN's past festival (migration 022): Beach, Please! 2026, sold through EPS, as its export of 13 July 2026 left it; adds only what is missing
do $$ begin
  if to_regprocedure('public._uan_bp2026_seed(numeric)') is not null then perform public._uan_bp2026_seed(1); end if;
end $$;

-- UAN's docs (migration 024): the team's pages for Beach, Please! 2027; added once
do $$ begin
  if to_regprocedure('public._uan_docs_seed()') is not null then perform public._uan_docs_seed(); end if;
  if to_regprocedure('public._uan_docs_seed_more()') is not null then perform public._uan_docs_seed_more(); end if;
  if to_regprocedure('public._uan_links_seed()') is not null then perform public._uan_links_seed(); end if;
  if to_regprocedure('public._uan_budget_seed()') is not null then perform public._uan_budget_seed(); end if;
  if to_regprocedure('public._uan_papers_seed()') is not null then perform public._uan_papers_seed(); end if;
  if to_regprocedure('public._uan_crew_seed()') is not null then perform public._uan_crew_seed(); end if;
  if to_regprocedure('public._uan_lineup_seed()') is not null then perform public._uan_lineup_seed(); end if;
  if to_regprocedure('public._uan_partners_seed()') is not null then perform public._uan_partners_seed(); end if;
  if to_regprocedure('public._uan_org_seed()') is not null then perform public._uan_org_seed(); end if;
  if to_regprocedure('public._uan_contacts_seed()') is not null then perform public._uan_contacts_seed(); end if;
  if to_regprocedure('public._uan_role_docs_seed()') is not null then perform public._uan_role_docs_seed(); end if;
  if to_regprocedure('public._dept_log_backfill(uuid)') is not null then perform public._dept_log_backfill(null); end if;
  if to_regprocedure('public._uan_changes_seed()') is not null then perform public._uan_changes_seed(); end if;
  if to_regprocedure('public._uan_show_seed()') is not null then perform public._uan_show_seed(); end if;
end $$;

select public.demo_seed();

-- the market's official sales, spread over the weeks since each sale opened (018)
do $$ begin
  if to_regprocedure('public._showcase_backdate()') is not null then perform public._showcase_backdate(); end if;
end $$;

select cron.schedule('new-horizon-demo', '30 seconds', $$select public.demo_tick()$$);

-- the timed sale (migration 019): Closing Party Costinești goes on sale every 10 minutes (2.5-minute countdown, 10.000
-- simulated fans in the waiting room), and the year-long sales get their price waves; pg_cron moves it every 10 seconds
do $$ begin
  if to_regprocedure('public._demo_drop_setup()') is not null then
    perform public._demo_drop_setup();
    perform cron.schedule('new-horizon-drop', '10 seconds', 'select public.demo_drop_tick()');
  end if;
end $$;

-- Verificare: bilete și vânzări demo pe eveniment, plus sarcina programată.
select e.name,
  (select count(*) from public.tickets k where k.event_id = e.id and k.owner_token like 'demo-fan-%') as bilete_demo,
  (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'sold') as revanzari,
  (select count(*) from public.resale_listings l where l.event_id = e.id and l.status = 'open') as anunturi_deschise,
  (select count(*) from public.resale_orders o where o.event_id = e.id and o.status = 'open') as cereri_deschise
from public.events e where e.listed and not e.is_loadtest order by e.starts_at;
select jobname, schedule, active from cron.job where jobname in ('new-horizon-demo', 'new-horizon-drop');
