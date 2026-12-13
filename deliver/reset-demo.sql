-- New Horizon · resetare demo
-- Șterge toate cumpărăturile, revânzările, scanările și jurnalul de audit, ca echipa să pornească de la zero.
-- Golește bifele, responsabilii și termenele puse de mână în planurile evenimentelor (pașii dovediți de date se bifează
-- singuri din nou), pașii adăugați de echipă, cererile de aprobare și alertele de la poartă, notificările, comentariile,
-- excepțiile de la reguli, acreditările neemise, pontajele, incidentele și deconturile înghețate; reactivează oamenii
-- dezactivați în timpul unui demo.
-- Păstrează: brandurile, adminii și politicile lor, evenimentele cu harta lor (zile, zone, porți), tipurile de bilete (cu
-- valurile de preț), brief-urile, regulile, echipele și turele, acreditările emise, drepturile, echipa
-- (PIN-urile și cine lucrează la ce eveniment), rezultatele testului de încărcare și ale laboratorului de boți.
-- Readuce protecția anti-bot la setările implicite ale platformei (fără pauză, fără mod strict) și revânzarea la ce cere
-- mărimea fiecărui eveniment (activă; la o seară mică prețul oficial, la evenimentele medii și mari 1,2 × prețul oficial;
-- pe o bază fără migrarea 012, 1,5 × pentru toate).
-- Păstrează conturile fanilor și passkey-urile lor; șterge înscrierile, sesiunile și codurile de pe email.
-- Oprește piața demo și șterge conturile fanilor simulați (pornește-o din nou cu demo-start.sql).
-- Rulează în Supabase → SQL Editor → New query → Run.

begin;

delete from public.resale_bids;
delete from public.resale_listings;
delete from public.resale_orders;
delete from public.tickets;
delete from public.orders;
-- imports from the festival's provider (022): the history goes with the tickets; demo-start.sql seeds Beach, Please! 2026 again
do $$ begin if to_regclass('public.ticket_imports') is not null then delete from public.ticket_imports; end if; end $$;
delete from public.holds;
delete from public.queue_entries;
delete from public.bot_blocks;
set local nh.audit_wipe = 'on';   -- the audit log is append-only (014); only this reset may empty it
delete from public.audit_log;
do $$ begin if to_regclass('public.dept_log') is not null then delete from public.dept_log; delete from public.doc_suggestions; end if; end $$;
do $$ begin if to_regclass('public.site_log') is not null then delete from public.site_log; delete from public.area_counts; delete from public.weather_readings; end if; end $$;
do $$ begin if to_regclass('public.bank_lines') is not null then update public.invoices set bank_line = null where bank_line is not null; delete from public.bank_lines; delete from public.bank_imports; end if; end $$;
do $$ begin if to_regclass('public.traders') is not null then delete from public.trader_payments; delete from public.trader_sales; delete from public.traders; delete from public.sponsor_payments; delete from public.sponsor_items; delete from public.sponsors; end if; end $$;
delete from public.staff_sessions;
delete from public.agent_usage;
delete from public.bot_challenges;
delete from public.devices;
delete from public.rate_hits;
delete from public.settings where key = 'bot';
delete from public.event_registrations;
delete from public.account_sessions;
delete from public.account_codes;
delete from public.webauthn_challenges;
update public.events set last_draw_at = null;
update public.events set resale_enabled = true, resale_cap_pct = 150;
-- each event's size brings its own resale cap (migration 012)
do $$ begin
  if to_regprocedure('public._size_def(text)') is not null then
    update public.events e set resale_cap_pct = (public._size_def(public._scale(e))->>'resale_cap_pct')::int;
  end if;
  -- and never above the brand's rule (014: Beach, Please! 120%)
  if to_regprocedure('public._org_rules(uuid)') is not null then
    update public.events e set resale_cap_pct = least(e.resale_cap_pct, (public._org_rules(e.id)->>'resale_cap_max')::int);
  end if;
end $$;
-- planurile evenimentelor (migrarea 010) și cererile de aprobare și alertele de la poartă (migrarea 011);
-- o bază pornită doar din nibiru-setup.sql nu are aceste tabele
do $$ begin
  if to_regclass('public.event_tasks') is not null then delete from public.event_tasks; end if;
  if to_regclass('public.staff_requests') is not null then delete from public.staff_requests; end if;
  if to_regclass('public.event_steps') is not null then delete from public.event_steps; end if;   -- the team's own plan steps (013)
  -- the lineup and production (031, 032): the demo's own artists, deliveries and equipment (stages and docks stay)
  if to_regclass('public.artists') is not null then delete from public.artists; delete from public.deliveries; delete from public.equipment; end if;
  -- the budget and the workforce (029, 030): the demo's own, set up again by demo-start.sql
  if to_regclass('public.captures') is not null then
    delete from public.telegram_fetch; delete from public.contract_payments; delete from public.contracts; delete from public.captures;
  end if;
  if to_regclass('public.budget_moves') is not null then
    delete from public.budget_moves; delete from public.budget_plans; update public.teams set budget = null, budget_baseline = null where budget is not null or budget_baseline is not null;
  end if;
  if to_regclass('public.invoices') is not null then delete from public.invoices; delete from public.purchase_orders; delete from public.budget_lines; end if;
  if to_regclass('public.crew') is not null then delete from public.crew_assignments; delete from public.crew_shifts; delete from public.crew; end if;
  -- Telegram (028): what waited to be sent, the decisions offered, the codes and the updates seen; who linked stays
  if to_regclass('public.telegram_outbox') is not null then
    delete from public.telegram_outbox; delete from public.telegram_pending; delete from public.telegram_codes; delete from public.telegram_updates;
  end if;
  -- the platform concept (014–017): failed sign-ins, notifications and broadcasts, plan comments, rule exceptions,
  -- credentials not yet issued, shift check-ins, incidents and frozen statements; people deactivated during a demo come back
  if to_regclass('public.staff_login_failures') is not null then delete from public.staff_login_failures; end if;
  if to_regclass('public.staff') is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'staff' and column_name = 'active') then
    update public.staff set active = true, deactivated_at = null, deactivated_by = null where not active;
    update public.event_staff es set ends_on = (select coalesce(e.ends_at, e.starts_at)::date + 1 from public.events e where e.id = es.event_id) where es.ends_on < current_date;
  end if;
  if to_regclass('public.notifications') is not null then delete from public.notifications; delete from public.broadcasts; delete from public.step_comments; delete from public.rule_exceptions; end if;
  if to_regclass('public.credentials') is not null then
    delete from public.credentials where status <> 'issued';
    update public.shift_posts set checked_in_at = null;
    delete from public.incidents;
  end if;
  if to_regclass('public.event_statements') is not null then delete from public.event_statements; update public.events set settled_at = null; end if;
end $$;

update public.ticket_types set sold = 0, held = 0;
update public.events set shuffled = false, next_pos = 0;

delete from public.accounts where email_canon like '%@demo.example';
update public.settings set value = 'off' where key = 'demo';

commit;

-- Verificare: fiecare eveniment listat are 0 vândute, iar Beach, Please! 2027 are 130.000 de abonamente disponibile
-- (plus 8.000 de Camping Pass), Sunset Session 3.520.
select e.name, sum(t.sold) as vandute, sum(t.capacity - t.sold - t.held) filter (where not t.addon) as disponibile
from public.events e join public.ticket_types t on t.event_id = e.id
where not e.is_loadtest and e.listed
group by e.name, e.starts_at
order by e.starts_at;
