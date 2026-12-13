-- 042: Home's per-edition counts on a real database (13 Dec 2026). With Beach, Please! 2026 loaded (135.000 tickets, 61.000
-- orders), console_home counted each edition's entries and income over every ticket and order and could pass the browser key's
-- 3-second statement limit on Supabase for people who see every edition. Indexes for exactly those counts; nothing else changes.
create index if not exists tickets_event_status_idx on public.tickets(event_id, status);
create index if not exists orders_event_idx on public.orders(event_id);
analyze public.tickets;
analyze public.orders;
analyze public.ticket_types;
