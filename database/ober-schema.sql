-- OBER independent backend schema.
-- Apply this script in the SQL editor of OBER's dedicated Supabase project.
-- Do not use the Let's Go or WhatsShop database for OBER.

create extension if not exists pgcrypto;

do $$ begin
  create type public.ober_role as enum ('customer','driver','courier','admin','dispatcher');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.ober_service_type as enum ('taxi','delivery','parcel');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.ober_service_status as enum
    ('requested','accepted','arriving','in_progress','completed','cancelled');
exception when duplicate_object then null; end $$;

create table if not exists public.ober_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  phone text,
  role public.ober_role not null default 'customer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ober_driver_profiles (
  user_id uuid primary key references public.ober_profiles(id) on delete cascade,
  vehicle_type text,
  vehicle_make text,
  vehicle_model text,
  vehicle_color text,
  vehicle_plate text,
  is_available boolean not null default false,
  is_verified boolean not null default false,
  rating numeric(3,2) not null default 5.00 check (rating between 0 and 5),
  last_lat double precision,
  last_lng double precision,
  last_location_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.ober_service_requests (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.ober_profiles(id),
  driver_id uuid references public.ober_profiles(id),
  service_type public.ober_service_type not null,
  status public.ober_service_status not null default 'requested',
  pickup_label text not null,
  pickup_lat double precision not null,
  pickup_lng double precision not null,
  destination_label text not null,
  destination_lat double precision not null,
  destination_lng double precision not null,
  recipient_name text,
  recipient_phone text,
  package_description text,
  estimated_fare numeric(12,2) not null default 0 check (estimated_fare >= 0),
  currency text not null default 'NIO',
  notes text,
  requested_at timestamptz not null default now(),
  accepted_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ober_service_customer_idx on public.ober_service_requests(customer_id, created_at desc);
create index if not exists ober_service_driver_idx on public.ober_service_requests(driver_id, status);
create index if not exists ober_service_dispatch_idx on public.ober_service_requests(status, service_type, created_at);

create table if not exists public.ober_driver_locations (
  driver_id uuid primary key references public.ober_profiles(id) on delete cascade,
  latitude double precision not null,
  longitude double precision not null,
  heading double precision,
  speed_mps double precision,
  recorded_at timestamptz not null default now()
);

create table if not exists public.ober_service_events (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.ober_service_requests(id) on delete cascade,
  actor_id uuid references public.ober_profiles(id),
  event_type text not null,
  message text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.ober_payments (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.ober_service_requests(id),
  payer_id uuid not null references public.ober_profiles(id),
  amount numeric(12,2) not null check (amount >= 0),
  currency text not null default 'NIO',
  method text not null default 'cash',
  status text not null default 'pending' check (status in ('pending','paid','failed','refunded')),
  external_reference text,
  created_at timestamptz not null default now()
);

create or replace function public.ober_handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.ober_profiles(id, full_name, phone)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data->>'full_name', ''),
      nullif(new.raw_user_meta_data->>'name', ''),
      nullif(new.raw_user_meta_data->>'display_name', ''),
      ''
    ),
    new.phone
  )
  on conflict (id) do update
    set full_name = case
      when public.ober_profiles.full_name = '' then excluded.full_name
      else public.ober_profiles.full_name
    end,
    phone = coalesce(public.ober_profiles.phone, excluded.phone);
  return new;
end;
$$;

drop trigger if exists ober_on_auth_user_created on auth.users;
create trigger ober_on_auth_user_created
after insert on auth.users
for each row execute procedure public.ober_handle_new_user();

create or replace function public.ober_touch_updated_at()
returns trigger language plpgsql
as $$ begin new.updated_at = now(); return new; end; $$;

drop trigger if exists ober_service_updated_at on public.ober_service_requests;
create trigger ober_service_updated_at before update on public.ober_service_requests
for each row execute procedure public.ober_touch_updated_at();

alter table public.ober_profiles enable row level security;
alter table public.ober_driver_profiles enable row level security;
alter table public.ober_service_requests enable row level security;
alter table public.ober_driver_locations enable row level security;
alter table public.ober_service_events enable row level security;
alter table public.ober_payments enable row level security;

drop policy if exists "profile read self or admin" on public.ober_profiles;
create policy "profile read self or admin" on public.ober_profiles for select to authenticated
using (id = auth.uid() or exists (select 1 from public.ober_profiles p where p.id = auth.uid() and p.role in ('admin','dispatcher')));

drop policy if exists "profile update self" on public.ober_profiles;
create policy "profile update self" on public.ober_profiles for update to authenticated
using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "driver profile read authenticated" on public.ober_driver_profiles;
create policy "driver profile read authenticated" on public.ober_driver_profiles for select to authenticated
using (user_id = auth.uid() or is_verified = true or exists (select 1 from public.ober_profiles p where p.id = auth.uid() and p.role in ('admin','dispatcher')));

drop policy if exists "driver profile self manage" on public.ober_driver_profiles;
create policy "driver profile self manage" on public.ober_driver_profiles for all to authenticated
using (user_id = auth.uid() or exists (select 1 from public.ober_profiles p where p.id = auth.uid() and p.role = 'admin'))
with check (user_id = auth.uid() or exists (select 1 from public.ober_profiles p where p.id = auth.uid() and p.role = 'admin'));

drop policy if exists "service read participant" on public.ober_service_requests;
create policy "service read participant" on public.ober_service_requests for select to authenticated
using (customer_id = auth.uid() or driver_id = auth.uid() or exists (select 1 from public.ober_profiles p where p.id = auth.uid() and p.role in ('admin','dispatcher')));

drop policy if exists "customer create service" on public.ober_service_requests;
create policy "customer create service" on public.ober_service_requests for insert to authenticated
with check (customer_id = auth.uid() and driver_id is null and status = 'requested');

drop policy if exists "participant update service" on public.ober_service_requests;
create policy "participant update service" on public.ober_service_requests for update to authenticated
using (customer_id = auth.uid() or driver_id = auth.uid() or exists (select 1 from public.ober_profiles p where p.id = auth.uid() and p.role in ('admin','dispatcher')))
with check (customer_id = auth.uid() or driver_id = auth.uid() or exists (select 1 from public.ober_profiles p where p.id = auth.uid() and p.role in ('admin','dispatcher')));

drop policy if exists "location read service participants" on public.ober_driver_locations;
create policy "location read service participants" on public.ober_driver_locations for select to authenticated
using (driver_id = auth.uid() or exists (
  select 1 from public.ober_service_requests s
  where s.driver_id = ober_driver_locations.driver_id and s.customer_id = auth.uid()
  and s.status in ('accepted','arriving','in_progress')
) or exists (select 1 from public.ober_profiles p where p.id = auth.uid() and p.role in ('admin','dispatcher')));

drop policy if exists "driver publish own location" on public.ober_driver_locations;
create policy "driver publish own location" on public.ober_driver_locations for all to authenticated
using (driver_id = auth.uid()) with check (driver_id = auth.uid());

drop policy if exists "events read participants" on public.ober_service_events;
create policy "events read participants" on public.ober_service_events for select to authenticated
using (exists (select 1 from public.ober_service_requests s where s.id = service_id and (s.customer_id = auth.uid() or s.driver_id = auth.uid()))
or exists (select 1 from public.ober_profiles p where p.id = auth.uid() and p.role in ('admin','dispatcher')));

drop policy if exists "events participant insert" on public.ober_service_events;
create policy "events participant insert" on public.ober_service_events for insert to authenticated
with check (actor_id = auth.uid() and exists (select 1 from public.ober_service_requests s where s.id = service_id and (s.customer_id = auth.uid() or s.driver_id = auth.uid())));

drop policy if exists "payments read payer or admin" on public.ober_payments;
create policy "payments read payer or admin" on public.ober_payments for select to authenticated
using (payer_id = auth.uid() or exists (select 1 from public.ober_profiles p where p.id = auth.uid() and p.role in ('admin','dispatcher')));

drop policy if exists "payer create payment" on public.ober_payments;
create policy "payer create payment" on public.ober_payments for insert to authenticated
with check (payer_id = auth.uid());

-- Realtime powers the live dispatch board, trip status and driver map.
do $$ begin
  alter publication supabase_realtime add table public.ober_service_requests;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.ober_driver_locations;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.ober_service_events;
exception when duplicate_object then null; when undefined_object then null; end $$;

grant usage on schema public to authenticated;
grant select, insert, update on public.ober_profiles to authenticated;
grant select, insert, update, delete on public.ober_driver_profiles to authenticated;
grant select, insert, update on public.ober_service_requests to authenticated;
grant select, insert, update, delete on public.ober_driver_locations to authenticated;
grant select, insert on public.ober_service_events to authenticated;
grant select, insert on public.ober_payments to authenticated;


-- Device subscriptions for Web Push notifications.
create table if not exists public.ober_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.ober_profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_secret text not null,
  device_label text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.ober_push_subscriptions enable row level security;
drop policy if exists "Users manage their own Ober push subscriptions" on public.ober_push_subscriptions;
create policy "Users manage their own Ober push subscriptions"
on public.ober_push_subscriptions for all to authenticated
using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.ober_push_subscriptions to authenticated;
