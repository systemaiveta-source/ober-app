create table if not exists public.ober_gmail_connections (
  id smallint primary key default 1 check (id = 1),
  sender_email text not null check (sender_email = 'jysolution@gmail.com'),
  connected_email text not null,
  refresh_token text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.ober_gmail_connections enable row level security;
revoke all on public.ober_gmail_connections from anon, authenticated;
grant all on public.ober_gmail_connections to service_role;

create table if not exists public.ober_email_campaigns (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users(id) on delete restrict,
  subject text not null,
  audience text not null,
  template text not null,
  total_recipients integer not null default 0,
  sent_count integer not null default 0,
  failed_count integer not null default 0,
  status text not null default 'processing' check (status in ('processing','completed','partial','failed')),
  results jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.ober_email_campaigns enable row level security;
revoke all on public.ober_email_campaigns from anon, authenticated;
grant all on public.ober_email_campaigns to service_role;
create index if not exists ober_email_campaigns_created_at_idx on public.ober_email_campaigns(created_at desc);

create table if not exists public.ober_email_delivery_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  template text not null,
  recipient_email text not null,
  sent_at timestamptz not null default now(),
  unique (user_id, template)
);
alter table public.ober_email_delivery_log enable row level security;
revoke all on public.ober_email_delivery_log from anon, authenticated;
grant all on public.ober_email_delivery_log to service_role;
