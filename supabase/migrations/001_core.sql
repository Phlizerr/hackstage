-- Nibiru Ticket prototype — core schema
-- Every table has RLS on and no policies: the browser can only use the RPC functions below.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- tables
create table public.events (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  subtitle text,
  venue text,
  starts_at timestamptz,
  description text,
  golive_at timestamptz not null default now(),
  admit_per_sec numeric not null default 5,
  admit_burst int not null default 20,
  max_per_person int not null default 4,
  pow_difficulty int not null default 4,          -- hex zeros required by the bot check
  resale_cap_pct numeric not null default 100,     -- resale ceiling, % of face value
  fee_platform_pct numeric not null default 10,
  fee_org_pct numeric not null default 3,
  shuffled boolean not null default false,
  next_pos bigint not null default 0,
  listed boolean not null default true,            -- shown on the public home page
  is_loadtest boolean not null default false,
  created_by text,
  created_at timestamptz not null default now()
);

create table public.ticket_types (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  description text,
  price int not null check (price >= 0),
  capacity int not null check (capacity >= 0),
  held int not null default 0,
  sold int not null default 0,
  sort int not null default 0,
  -- hard guarantee: the database itself refuses to oversell
  constraint inventory_never_oversold check (held >= 0 and sold >= 0 and held + sold <= capacity)
);

create table public.queue_entries (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  token text not null,
  position bigint,
  pre_golive boolean not null,
  joined_at timestamptz not null default now(),
  unique (event_id, token)
);
create index queue_pos_idx on public.queue_entries(event_id, position);

create table public.holds (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  ticket_type_id uuid not null references public.ticket_types(id) on delete cascade,
  token text not null,
  qty int not null check (qty > 0),
  status text not null default 'active',           -- active / converted / expired / cancelled
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index holds_active_idx on public.holds(ticket_type_id, status, expires_at);
create index holds_token_idx on public.holds(token, status);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  token text not null,
  buyer_name text not null,
  buyer_email text,
  total int not null,
  card_last4 text,
  created_at timestamptz not null default now()
);

create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  serial text unique not null,
  event_id uuid not null references public.events(id) on delete cascade,
  order_id uuid references public.orders(id) on delete cascade,
  ticket_type_id uuid not null references public.ticket_types(id) on delete cascade,
  face_value int not null,
  holder_name text not null,
  owner_token text not null,
  seed text not null,
  version int not null default 1,
  status text not null default 'valid',            -- valid / listed / checked_in
  checked_in_at timestamptz,
  created_at timestamptz not null default now()
);
create index tickets_owner_idx on public.tickets(owner_token);
create index tickets_event_idx on public.tickets(event_id);

create table public.resale_listings (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  seller_token text not null,
  min_price int not null,
  cap_price int not null,
  status text not null default 'open',             -- open / sold / cancelled / expired
  ends_at timestamptz not null,
  winner_token text,
  final_price int,
  fee_platform int,
  fee_org int,
  seller_payout int,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create table public.resale_bids (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.resale_listings(id) on delete cascade,
  bidder_token text not null,
  bidder_name text not null,
  amount int not null,
  created_at timestamptz not null default now()
);
create index bids_listing_idx on public.resale_bids(listing_id, amount desc, created_at);

create table public.staff (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text not null check (role in ('owner','manager','finance','gate')),
  pin text unique not null,
  invited_by text,
  created_at timestamptz not null default now()
);

create table public.staff_sessions (
  token text primary key,
  staff_id uuid not null references public.staff(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor text not null,
  role text not null,
  action text not null,
  detail text,
  outcome text not null                            -- allowed / denied
);

create table public.bot_blocks (
  id bigserial primary key,
  event_id uuid,
  reason text not null,
  at timestamptz not null default now()
);

create table public.agent_usage (
  id bigserial primary key,
  staff_id uuid,
  at timestamptz not null default now()
);

create table public.loadtest_runs (
  id bigserial primary key,
  at timestamptz not null default now(),
  summary jsonb not null
);

create table public.settings (
  key text primary key,
  value text not null
);

alter table public.events enable row level security;
alter table public.ticket_types enable row level security;
alter table public.queue_entries enable row level security;
alter table public.holds enable row level security;
alter table public.orders enable row level security;
alter table public.tickets enable row level security;
alter table public.resale_listings enable row level security;
alter table public.resale_bids enable row level security;
alter table public.staff enable row level security;
alter table public.staff_sessions enable row level security;
alter table public.audit_log enable row level security;
alter table public.bot_blocks enable row level security;
alter table public.agent_usage enable row level security;
alter table public.loadtest_runs enable row level security;
alter table public.settings enable row level security;
