-- New Horizon · șterge piața demo
-- Oprește sarcina programată și șterge tot ce au făcut fanii simulați: bilete, comenzi, anunțuri, cereri, conturi, înscrieri.
-- Fanii reali își păstrează biletele (inclusiv cele cumpărate de la un fan simulat), anunțurile și cererile.
-- O vânzare între un fan real și unul simulat dispare odată cu fanul simulat.
-- Rulează în Supabase → SQL Editor → New query → Run.

select cron.unschedule(jobid) from cron.job where jobname in ('new-horizon-demo', 'new-horizon-drop');
select public.demo_clear();

-- Verificare: nu mai rămâne nimic demo (toate valorile 0).
select
  (select count(*) from public.tickets where owner_token like 'demo-fan-%') as bilete_demo,
  (select count(*) from public.orders where token like 'demo-fan-%') as comenzi_demo,
  (select count(*) from public.resale_listings where seller_token like 'demo-fan-%') as anunturi_demo,
  (select count(*) from public.resale_orders where buyer_token like 'demo-fan-%') as cereri_demo,
  (select count(*) from public.accounts where email_canon like '%@demo.example') as conturi_demo,
  (select count(*) from cron.job where jobname = 'new-horizon-demo') as sarcini_programate;
