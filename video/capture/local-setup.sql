-- local only: Telegram linked for the people the film follows (fictional accounts), and the production team's group
insert into public.telegram_links(staff_id, tg_user, chat_id, username, first_name)
select s.id, 7000000 + row_number() over (order by s.name), 7000000 + row_number() over (order by s.name), u.username, split_part(s.name, ' ', 1)
from public.staff s join (values ('Victor Enache','victor_enache'),('Mihai Dobre','mihai_dobre'),('Radu Ionescu','radu_ionescu'),('Irina Matei','irina_matei'),
  ('Bianca Stan','bianca_stan'),('Andreea Marin','andreea_marin'),('George Neagu','george_neagu'),('Ilinca Rusu','ilinca_rusu')) u(name, username) on u.name = s.name
on conflict (staff_id) do nothing;
insert into public.telegram_groups(team_id, chat_id, title, linked_by, linked_name)
select t.id, -1009000000001, 'Producție și site · BP 2027', (select id from public.staff where name = 'Victor Enache'), 'Victor Enache'
from public.teams t join public.events e on e.id = t.event_id where e.slug = 'beach-please-2027' and t.name = 'Producție și site' and t.parent_id is null
on conflict do nothing;
select (select count(*) from public.telegram_links) links, (select count(*) from public.telegram_groups) groups;
-- the seeded money request waits for Mihai; the film makes it again through the screen, so his Telegram gets it
delete from public.staff_requests where id in (select request_id from public.budget_moves where status = 'pending');
delete from public.budget_moves where status = 'pending';
select count(*) pending_moves from public.budget_moves where status = 'pending';
