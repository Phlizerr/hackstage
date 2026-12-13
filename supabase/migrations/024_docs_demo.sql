-- 024 · UAN docs, the demo's pages (service role only; run by deliver/demo-start.sql and dev-server --demo).
-- The pages a festival team keeps for Beach, Please! 2027, written as they would write them: the safety plan (marked safety,
-- three earlier versions), production meeting notes with action items and mentions, the volunteer handbook, a private page
-- on the stage contract (marked contracts, shared with finance) and the North gates team's instructions. Adds them once.

create or replace function public._uan_docs_seed()
returns jsonb language plpgsql security definer set search_path = public as $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027');
  man public.staff; fin public.staff; ops public.staff; bia public.staff; ioa public.staff;
  nord uuid; prod uuid; plan uuid; notes uuid; m1 uuid; vol uuid; deal uuid; gates uuid; fin_rules uuid;
  mention text;
  v1 jsonb; v2 jsonb; v3 jsonb; v4 jsonb;
begin
  if bp is null then return jsonb_build_object('ok', false, 'error', 'no_event'); end if;
  if exists (select 1 from public.doc_pages where event_id = bp) then return jsonb_build_object('ok', true, 'seeded', false); end if;
  select * into man from public.staff where pin = '202601'; select * into fin from public.staff where pin = '202602';
  select * into ops from public.staff where pin = '202604'; select * into bia from public.staff where pin = '202605';
  select * into ioa from public.staff where pin = '202603';
  select id into nord from public.teams where event_id = bp and name = 'Porțile Nord';
  mention := '<span class="mention" data-p="' || ops.id || '" contenteditable="false">@' || split_part(ops.name, ' ·', 1) || '</span>';

  -- ---------------------------------------------------------------- the safety plan: four versions
  v1 := $j$[
    {"id":"s1","t":"p","x":"Planul de siguranță pentru cele cinci zile de festival. Se trimite Inspectoratului pentru Situații de Urgență cu 30 de zile înainte."},
    {"id":"s2","t":"h1","x":"Capacități pe zone"},
    {"id":"s3","t":"table","rows":[["Zona","Capacitate","Responsabil"],["Zona festivalului","120.000","Victor Enache"],["Golden Circle","8.000","Victor Enache"],["VIP","5.000","Bianca Stan"],["Camping","8.000","Oana Florea"]]},
    {"id":"s4","t":"h1","x":"Porți și program"},
    {"id":"s5","t":"ul","x":"Porțile Nord 1–4 și Sud 1–3: de la 16:00 la 02:00"},
    {"id":"s6","t":"ul","x":"Intrarea VIP: de la 17:00"},
    {"id":"s7","t":"ul","x":"Camping: non-stop, numai cu Camping Pass"}
  ]$j$::jsonb;
  v2 := v1 || $j$[
    {"id":"s8","t":"h1","x":"Evacuare"},
    {"id":"s9","t":"ol","x":"Opriți muzica de pe toate scenele de la regia centrală."},
    {"id":"s10","t":"ol","x":"Anunț pe ecrane și în sistemul de sonorizare, în română și engleză."},
    {"id":"s11","t":"ol","x":"Ruta A spre Porțile Nord, ruta B spre Porțile Sud, ruta C prin parcarea de producție."}
  ]$j$::jsonb;
  v3 := jsonb_set(v2, '{4,x}', '"Porțile Nord 1–4 și Sud 1–3: de la 16:00 la 02:00; vineri Nord se deschide la 15:30"'::jsonb);
  v4 := v3 || $j$[
    {"id":"s12","t":"callout","x":"<b>Vânt peste 60 km/h:</b> structurile scenelor se verifică, iar producția decide în 15 minute dacă oprește programul."},
    {"id":"s13","t":"h1","x":"Cine decide"},
    {"id":"s14","t":"ul","x":"Evacuarea: directorul festivalului, cu șeful de siguranță"},
    {"id":"s15","t":"ul","x":"Oprirea programului pentru vreme: șeful de producție"}
  ]$j$::jsonb;
  insert into public.doc_pages(event_id, title, content, info_class, version, sort, created_by, created_name, created_at, updated_by, updated_name, updated_at)
  values (bp, 'Plan de siguranță', v4, 'safety', 4, 0, bia.id, bia.name, now() - interval '24 days', ops.id, ops.name, now() - interval '2 days') returning id into plan;
  insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, started_at, at, note) values
    (plan, 1, 'Plan de siguranță', v1, bia.id, bia.name, now() - interval '24 days', now() - interval '24 days', 'creat'),
    (plan, 2, 'Plan de siguranță', v2, bia.id, bia.name, now() - interval '17 days', now() - interval '17 days', null),
    (plan, 3, 'Plan de siguranță', v3, ops.id, ops.name, now() - interval '6 days', now() - interval '6 days', null),
    (plan, 4, 'Plan de siguranță', v4, ops.id, ops.name, now() - interval '2 days', now() - interval '2 days', null);
  insert into public.doc_comments(page_id, block_id, staff_id, by_name, body, created_at) values
    (plan, 's3', man.id, man.name, 'Capacitatea din Golden Circle trebuie confirmată cu avizul ISU.', now() - interval '5 days');
  insert into public.doc_reads(page_id, staff_id, version, read_at) values (plan, man.id, 4, now() - interval '1 day'), (plan, bia.id, 3, now() - interval '6 days');

  -- ---------------------------------------------------------------- production meetings: a parent page and one meeting
  insert into public.doc_pages(event_id, title, content, sort, created_by, created_name, created_at, updated_by, updated_name, updated_at)
  values (bp, 'Ședințe de producție', $j$[{"id":"m0","t":"p","x":"O pagină pentru fiecare ședință de luni. Sarcinile cu termen intră în planul ediției."}]$j$::jsonb, 1,
    man.id, man.name, now() - interval '30 days', man.id, man.name, now() - interval '30 days') returning id into notes;
  insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, started_at, at, note)
  select notes, 1, title, content, man.id, man.name, created_at, created_at, 'creat' from public.doc_pages where id = notes;
  insert into public.doc_pages(parent_id, event_id, title, content, sort, created_by, created_name, created_at, updated_by, updated_name, updated_at)
  values (notes, bp, 'Ședința din 7 decembrie', replace($j$[
    {"id":"n1","t":"p","x":"Prezenți: Andreea Marin, Bianca Stan, Radu Ionescu, Mihai Dobre, Victor Enache."},
    {"id":"n2","t":"h2","x":"Decizii"},
    {"id":"n3","t":"ul","x":"Furnizorul de scenă rămâne același ca în 2026; contractul se semnează până pe 15 ianuarie."},
    {"id":"n4","t":"ul","x":"Porțile Nord se deschid la 15:30 vinerea (cap de afiș devreme)."},
    {"id":"n5","t":"h2","x":"De făcut"},
    {"id":"n6","t":"todo","c":true,"x":"Trimite planul de siguranță actualizat la ISU"},
    {"id":"n7","t":"todo","x":"@@OPS@@ confirmă cu SecurPro 12 oameni în plus la Nord vinerea"},
    {"id":"n8","t":"todo","x":"Bugetul de producție revizuit, înainte de ședința din 14 decembrie"}
  ]$j$, '@@OPS@@', replace(mention, '"', '\"'))::jsonb, 0,
    man.id, man.name, now() - interval '5 days', man.id, man.name, now() - interval '5 days') returning id into m1;
  insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, started_at, at, note)
  select m1, 1, title, content, man.id, man.name, created_at, created_at, 'creat' from public.doc_pages where id = m1;

  -- ---------------------------------------------------------------- the volunteer handbook
  insert into public.doc_pages(event_id, title, content, sort, created_by, created_name, created_at, updated_by, updated_name, updated_at)
  values (bp, 'Manualul voluntarului', $j$[
    {"id":"h1","t":"p","x":"Tot ce trebuie să știe un voluntar înainte de prima tură."},
    {"id":"h2","t":"h1","x":"Înainte de festival"},
    {"id":"h3","t":"todo","x":"Contractul de voluntariat semnat"},
    {"id":"h4","t":"todo","x":"Instruirea de siguranță (o oră, online)"},
    {"id":"h5","t":"todo","x":"Fotografia pentru acreditare"},
    {"id":"h6","t":"h1","x":"În ziua turei"},
    {"id":"h7","t":"ol","x":"Vino la cortul de voluntari cu 30 de minute înainte."},
    {"id":"h8","t":"ol","x":"Fă check-in la coordonatorul turei tale."},
    {"id":"h9","t":"ol","x":"Masa e inclusă: tichetul vine cu acreditarea."},
    {"id":"h10","t":"toggle","x":"Dacă nu poți ajunge la tură"},
    {"id":"h11","t":"p","i":1,"x":"Anunță-ți coordonatorul cu cel puțin 24 de ore înainte, ca să găsească pe altcineva."},
    {"id":"h12","t":"quote","x":"Fără acreditare nu se intră în zona de lucru, nici măcar pentru o tură scurtă."}
  ]$j$::jsonb, 2, bia.id, bia.name, now() - interval '20 days', bia.id, bia.name, now() - interval '9 days') returning id into vol;
  insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, started_at, at, note)
  select vol, 1, title, content, bia.id, bia.name, created_at, updated_at, 'creat' from public.doc_pages where id = vol;

  -- ---------------------------------------------------------------- the stage contract: private, contracts, shared with finance
  insert into public.doc_pages(event_id, title, content, visibility, info_class, sort, created_by, created_name, created_at, updated_by, updated_name, updated_at)
  values (bp, 'Contract scenă: negociere', $j$[
    {"id":"c1","t":"p","x":"Oferta furnizorului de scenă pentru Main Stage și Stage B, cu montaj și demontaj."},
    {"id":"c2","t":"table","rows":[["Element","2026","Oferta 2027"],["Main Stage","412.000 €","438.000 €"],["Stage B","176.000 €","184.000 €"],["Montaj și demontaj","inclus","18.000 €"]]},
    {"id":"c3","t":"callout","x":"Cerem montajul inclus, ca în 2026, sau o reducere de 3% la total."},
    {"id":"c4","t":"todo","x":"Răspunsul furnizorului până pe 20 decembrie"}
  ]$j$::jsonb, 'private', 'contracts', 3, man.id, man.name, now() - interval '8 days', man.id, man.name, now() - interval '3 days') returning id into deal;
  insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, started_at, at, note)
  select deal, 1, title, content, man.id, man.name, created_at, updated_at, 'creat' from public.doc_pages where id = deal;
  insert into public.doc_shares(page_id, role, can_edit) values (deal, 'finance', true);

  -- ---------------------------------------------------------------- the North gates team
  if nord is not null then
    insert into public.doc_pages(event_id, team_id, title, content, sort, created_by, created_name, created_at, updated_by, updated_name, updated_at)
    values (bp, nord, 'Instrucțiuni Porțile Nord', $j$[
      {"id":"g1","t":"h2","x":"La începutul turei"},
      {"id":"g2","t":"ol","x":"Deschide scannerul și descarcă lista biletelor cât ai internet."},
      {"id":"g3","t":"ol","x":"Fă check-in la postul tău."},
      {"id":"g4","t":"h2","x":"Coada trece de 20 de minute"},
      {"id":"g5","t":"p","x":"Apasă „Cheamă coordonatorul” din scanner. Nu deschide singur poarta de urgență."},
      {"id":"g6","t":"callout","x":"Brățara se pune doar după ce scannerul arată „Valid”."}
    ]$j$::jsonb, 0, ops.id, ops.name, now() - interval '12 days', ops.id, ops.name, now() - interval '12 days') returning id into gates;
    insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, started_at, at, note)
    select gates, 1, title, content, ops.id, ops.name, created_at, created_at, 'creat' from public.doc_pages where id = gates;
  end if;

  -- ---------------------------------------------------------------- an organization page from finance
  if not exists (select 1 from public.doc_pages where event_id is null and title = 'Cum facem plățile către furnizori') then
    insert into public.doc_pages(title, content, sort, created_by, created_name, created_at, updated_by, updated_name, updated_at)
    values ('Cum facem plățile către furnizori', $j$[
      {"id":"f1","t":"p","x":"Pentru toate edițiile grupului."},
      {"id":"f2","t":"ol","x":"Comanda se aprobă în UAN înainte de factură."},
      {"id":"f3","t":"ol","x":"Factura vine pe adresa de facturare a brandului, cu numărul comenzii."},
      {"id":"f4","t":"ol","x":"Plata pleacă în 30 de zile de la factură, după ce șeful de departament confirmă livrarea."}
    ]$j$::jsonb, 0, fin.id, fin.name, now() - interval '40 days', fin.id, fin.name, now() - interval '40 days') returning id into fin_rules;
    insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, started_at, at, note)
    select fin_rules, 1, title, content, fin.id, fin.name, created_at, created_at, 'creat' from public.doc_pages where id = fin_rules;
  end if;
  return jsonb_build_object('ok', true, 'seeded', true, 'pages', (select count(*) from public.doc_pages where archived_at is null));
end $$;

revoke execute on function public._uan_docs_seed() from public, anon, authenticated;
