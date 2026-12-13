-- Demo data (fictional). PINs for the owner and the load-test key are set separately and not shown in the app.

insert into public.events(slug, name, subtitle, venue, starts_at, description, golive_at, admit_per_sec, admit_burst,
                          max_per_person, pow_difficulty)
values ('sunset-session', 'NIBIRU Sunset Session', 'DJ sets la apus, direct pe plajă',
        'NIBIRU Arena, Costinești', '2027-07-17 19:00:00+03',
        'O seară de muzică electronică la apus, pe plaja din Costinești. Bilete nominale, cu cod QR care se schimbă la fiecare 15 secunde. Revânzare doar prin platformă, la maximum prețul inițial.',
        now() - interval '1 minute', 3, 50, 4, 4);

insert into public.ticket_types(event_id, name, description, price, capacity, sort)
select id, x.name, x.descr, x.price, x.cap, x.sort from public.events,
  (values ('Acces General', 'Acces în zona principală', 149, 3000, 0),
          ('Fan Pit', 'Zona din fața scenei', 249, 400, 1),
          ('VIP Lounge', 'Lounge cu bar dedicat și terasă', 499, 120, 2)) as x(name, descr, price, cap, sort)
where slug = 'sunset-session';

insert into public.events(slug, name, subtitle, venue, starts_at, description, golive_at, admit_per_sec, admit_burst,
                          max_per_person, pow_difficulty, listed, is_loadtest)
values ('test-incarcare', 'Eveniment de test pentru încărcare', 'Intern — folosit doar de testul de încărcare',
        'Infrastructură de test', '2027-07-01 20:00:00+03', 'Eveniment intern pentru testul de încărcare.',
        now() + interval '1 day', 400, 200, 4, 2, false, true);

insert into public.ticket_types(event_id, name, description, price, capacity, sort)
select id, 'Acces General', 'Bilet de test', 149, 20000, 0 from public.events where slug = 'test-incarcare';

insert into public.staff(name, role, pin) values
  ('Andreea · Manager eveniment', 'manager', '202601'),
  ('Mihai · Finanțe', 'finance', '202602'),
  ('Ioana · Poartă', 'gate', '202603');
