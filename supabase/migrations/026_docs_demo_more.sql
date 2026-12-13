-- 026 · UAN docs, the demo's second part (service role only; run after _uan_docs_seed by deliver/demo-start.sql and dev-server --demo):
-- icons and covers on the pages, two databases (supplier contracts, artist advancing; the artists are invented), the stage offer
-- as a PDF with two versions, the plan's open steps live in the meeting notes, the safety plan approved at v3 (v4 is newer)
-- and the volunteer handbook waiting for the edition manager's sign-off. Adds what is missing.

create or replace function public._uan_docs_seed_more()
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare bp uuid := (select id from public.events where slug = 'beach-please-2027');
  man public.staff; fin public.staff; ops public.staff; bia public.staff;
  cdb uuid; adb uuid; deal uuid; plan uuid; meet uuid; hand uuid; fid uuid; pdf1 bytea; pdf2 bytea; r record; k int := 0;
begin
  if bp is null or not exists (select 1 from public.doc_pages where event_id = bp) then return jsonb_build_object('ok', false, 'error', 'run _uan_docs_seed first'); end if;
  if exists (select 1 from public.doc_pages where event_id = bp and kind = 'database') then return jsonb_build_object('ok', true, 'seeded', false); end if;
  select * into man from public.staff where pin = '202601'; select * into fin from public.staff where pin = '202602';
  select * into ops from public.staff where pin = '202604'; select * into bia from public.staff where pin = '202605';

  -- icons and covers
  update public.doc_pages set icon = 'shield', cover = 'edition' where event_id = bp and title = 'Plan de siguranță';
  update public.doc_pages set icon = 'people' where event_id = bp and title in ('Ședințe de producție', 'Ședința din 7 decembrie');
  update public.doc_pages set icon = 'book', cover = 'sand' where event_id = bp and title = 'Manualul voluntarului';
  update public.doc_pages set icon = 'contract' where event_id = bp and title = 'Contract scenă: negociere';
  update public.doc_pages set icon = 'gate' where event_id = bp and title = 'Instrucțiuni Porțile Nord';
  update public.doc_pages set icon = 'money' where event_id is null and title = 'Cum facem plățile către furnizori';
  select id into plan from public.doc_pages where event_id = bp and title = 'Plan de siguranță';
  select id into meet from public.doc_pages where event_id = bp and title = 'Ședința din 7 decembrie';
  select id into hand from public.doc_pages where event_id = bp and title = 'Manualul voluntarului';
  select id into deal from public.doc_pages where event_id = bp and title = 'Contract scenă: negociere';

  -- the plan's open steps, live, under the meeting's to-dos
  update public.doc_pages set content = content || '[{"id":"n9","t":"h2","x":"Planul ediției, acum"},{"id":"n10","t":"live","src":"plan"}]'::jsonb where id = meet;

  -- the safety plan was approved at v3; v4 came after
  insert into public.doc_signoffs(page_id, version, requested_by, requested_name, approver, approver_name, note, status, decided_at, created_at)
  values (plan, 3, ops.id, ops.name, man.id, man.name, 'Varianta pentru ISU', 'approved', now() - interval '5 days', now() - interval '6 days');
  -- the handbook waits for the edition manager
  insert into public.doc_signoffs(page_id, version, requested_by, requested_name, approver, approver_name, note, status, created_at)
  values (hand, 1, bia.id, bia.name, man.id, man.name, 'Îl trimitem voluntarilor după aprobare', 'open', now() - interval '1 day');

  -- the stage offer, as the supplier sent it, twice
  pdf1 := convert_to(E'%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>endobj\n4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n5 0 obj<</Length 150>>stream\nBT /F1 20 Tf 60 760 Td (Oferta scena 2027) Tj /F1 12 Tf 0 -36 Td (Main Stage: 438.000 EUR) Tj 0 -18 Td (Stage B: 184.000 EUR) Tj 0 -18 Td (Montaj si demontaj: 18.000 EUR) Tj ET\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF', 'UTF8');
  pdf2 := convert_to(E'%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>endobj\n4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n5 0 obj<</Length 160>>stream\nBT /F1 20 Tf 60 760 Td (Oferta scena 2027 - revizuita) Tj /F1 12 Tf 0 -36 Td (Main Stage: 432.000 EUR) Tj 0 -18 Td (Stage B: 184.000 EUR) Tj 0 -18 Td (Montaj si demontaj: inclus) Tj ET\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF', 'UTF8');
  insert into public.doc_files(page_id, name, mime, version, size, created_by, created_name, created_at, updated_name, updated_at)
  values (deal, 'oferta-scena-2027-rev.pdf', 'application/pdf', 2, length(pdf2), man.id, man.name, now() - interval '8 days', man.name, now() - interval '3 days') returning id into fid;
  insert into public.doc_file_versions(file_id, version, name, mime, size, data, by_staff, by_name, note, at) values
    (fid, 1, 'oferta-scena-2027.pdf', 'application/pdf', length(pdf1), pdf1, man.id, man.name, null, now() - interval '8 days'),
    (fid, 2, 'oferta-scena-2027-rev.pdf', 'application/pdf', length(pdf2), pdf2, man.id, man.name, 'montajul inclus, Main Stage −6.000 €', now() - interval '3 days');
  update public.doc_pages set content = content || jsonb_build_array(jsonb_build_object('id', 'c5', 't', 'file', 'fid', fid)) where id = deal;

  -- supplier contracts
  insert into public.doc_pages(event_id, title, kind, icon, info_class, sort, created_by, created_name, created_at, updated_by, updated_name, updated_at, schema, views, content)
  values (bp, 'Contracte furnizori', 'database', 'contract', 'contracts', 4, man.id, man.name, now() - interval '35 days', man.id, man.name, now() - interval '1 day',
    '[{"id":"st","name":"Stare","type":"select","options":[{"id":"o1","name":"Ciornă","color":"sand"},{"id":"o2","name":"În negociere","color":"sun"},{"id":"o3","name":"Semnat","color":"ok"},{"id":"o4","name":"Plătit","color":"sea"}]},
      {"id":"val","name":"Valoare","type":"money"},{"id":"due","name":"Termen","type":"date"},{"id":"own","name":"Responsabil","type":"person"},{"id":"sup","name":"Furnizor","type":"text"}]'::jsonb,
    '[{"id":"v1","name":"Toate","type":"table","sort":{"prop":"due","dir":"asc"}},{"id":"v2","name":"Pe stări","type":"board","group":"st"},{"id":"v3","name":"Termene","type":"calendar","date":"due"}]'::jsonb, '[]'::jsonb)
  returning id into cdb;
  insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, started_at, at, note) values (cdb, 1, 'Contracte furnizori', '[]'::jsonb, man.id, man.name, now() - interval '35 days', now() - interval '35 days', 'creat');
  for r in select * from (values
      ('Main Stage și Stage B', 'o2', 622000, '2027-01-15', man.id, 'Scena Pro SRL'),
      ('Generatoare și distribuție', 'o3', 186000, '2027-02-01', ops.id, 'Electro Event SRL'),
      ('Garduri și porți', 'o3', 74500, '2027-03-01', ops.id, 'Gard Mobil SRL'),
      ('Toalete ecologice', 'o1', 52000, '2027-03-15', bia.id, 'EcoSan Grup'),
      ('Pază și control acces', 'o3', 412000, '2027-01-31', ops.id, 'SecurPro SRL'),
      ('Ambulanță și punct medical', 'o2', 96000, '2027-02-15', bia.id, 'MedEvent'),
      ('Stații radio, 400 de bucăți', 'o4', 18600, '2026-12-20', ops.id, 'RadioLink'),
      ('Curățenie pe tura de noapte', 'o1', 64000, '2027-04-01', bia.id, 'CleanFest SRL')) as x(t, st, val, due, own, sup) loop
    k := k + 1;
    insert into public.doc_pages(parent_id, event_id, title, props, info_class, sort, created_by, created_name, created_at, updated_by, updated_name, updated_at)
    values (cdb, bp, r.t, jsonb_build_object('st', r.st, 'val', r.val, 'due', r.due, 'own', r.own, 'sup', r.sup), 'contracts', k, man.id, man.name, now() - (40 - k) * interval '1 day', man.id, man.name, now() - k * interval '1 day');
  end loop;

  -- artist advancing (invented artists)
  insert into public.doc_pages(event_id, title, kind, icon, sort, created_by, created_name, created_at, updated_by, updated_name, updated_at, schema, views, content)
  values (bp, 'Advancing artiști', 'database', 'music', 5, bia.id, bia.name, now() - interval '18 days', bia.id, bia.name, now() - interval '2 days',
    '[{"id":"stg","name":"Scenă","type":"select","options":[{"id":"o1","name":"Main Stage","color":"ink"},{"id":"o2","name":"Stage B","color":"sun"},{"id":"o3","name":"Beach Stage","color":"sea"}]},
      {"id":"day","name":"Ziua","type":"date"},{"id":"rid","name":"Rider primit","type":"checkbox"},{"id":"htl","name":"Hotel","type":"checkbox"},{"id":"trn","name":"Transport","type":"checkbox"},
      {"id":"own","name":"Responsabil","type":"person"}]'::jsonb,
    '[{"id":"v1","name":"Toți","type":"table","sort":{"prop":"day","dir":"asc"}},{"id":"v2","name":"Pe scene","type":"board","group":"stg"},{"id":"v3","name":"Pe zile","type":"calendar","date":"day"}]'::jsonb, '[]'::jsonb)
  returning id into adb;
  insert into public.doc_versions(page_id, version, title, content, by_staff, by_name, started_at, at, note) values (adb, 1, 'Advancing artiști', '[]'::jsonb, bia.id, bia.name, now() - interval '18 days', now() - interval '18 days', 'creat');
  k := 0;
  for r in select * from (values
      ('Nova Kid', 'o1', '2027-07-07', true, true, false), ('Lila Vertigo', 'o1', '2027-07-08', true, false, false), ('Cartel 404', 'o2', '2027-07-08', false, false, false),
      ('DJ Marmură', 'o3', '2027-07-09', true, true, true), ('Sora Mare', 'o2', '2027-07-10', true, true, false), ('Atlas Uno', 'o1', '2027-07-11', false, false, false),
      ('Duo Faleză', 'o3', '2027-07-11', true, false, false)) as x(t, stg, day, rid, htl, trn) loop
    k := k + 1;
    insert into public.doc_pages(parent_id, event_id, title, props, sort, created_by, created_name, created_at, updated_by, updated_name, updated_at)
    values (adb, bp, r.t, jsonb_strip_nulls(jsonb_build_object('stg', r.stg, 'day', r.day, 'rid', case when r.rid then true end, 'htl', case when r.htl then true end,
        'trn', case when r.trn then true end, 'own', bia.id)), k, bia.id, bia.name, now() - interval '18 days', bia.id, bia.name, now() - k * interval '1 day');
  end loop;
  return jsonb_build_object('ok', true, 'seeded', true);
end $$;

revoke execute on function public._uan_docs_seed_more() from public, anon, authenticated;
