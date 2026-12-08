-- OBER mobility operations foundation: driver assets, trip requests and event history.
create table public.driver_profiles (
 user_id uuid primary key references auth.users(id) on delete cascade,
 country_code char(2) not null references public.countries(code),
 city_id uuid references public.cities(id),
 onboarding_status text not null default 'pending' check (onboarding_status in ('pending','approved','rejected','suspended')),
 availability_status text not null default 'offline' check (availability_status in ('offline','available','on_trip','paused')),
 rating numeric(3,2) not null default 5.00 check (rating between 0 and 5),
 completed_trips integer not null default 0 check (completed_trips >= 0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.driver_vehicles (
 id uuid primary key default gen_random_uuid(),
 driver_user_id uuid not null references public.driver_profiles(user_id) on delete cascade,
 service_code text not null references public.service_types(code),
 vehicle_type text not null, make text, model text,
 model_year smallint check (model_year between 1950 and 2100),
 color text, registration_country char(2) references public.countries(code),
 registration_number text,
 verification_status text not null default 'pending' check (verification_status in ('pending','approved','rejected','suspended')),
 is_active boolean not null default false,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index driver_vehicles_registration_unique on public.driver_vehicles(registration_country,registration_number) where registration_number is not null;
create index driver_vehicles_driver_idx on public.driver_vehicles(driver_user_id);
create table public.ride_requests (
 id uuid primary key default gen_random_uuid(),
 customer_user_id uuid not null references auth.users(id),
 driver_user_id uuid references public.driver_profiles(user_id),
 vehicle_id uuid references public.driver_vehicles(id),
 country_code char(2) not null references public.countries(code),
 city_id uuid references public.cities(id),
 service_code text not null references public.service_types(code),
 status text not null default 'requested' check (status in ('requested','searching','accepted','driver_arriving','in_progress','completed','cancelled','no_driver')),
 pickup_label text not null,
 pickup_latitude numeric(10,7) not null check (pickup_latitude between -90 and 90),
 pickup_longitude numeric(10,7) not null check (pickup_longitude between -180 and 180),
 destination_label text not null,
 destination_latitude numeric(10,7) not null check (destination_latitude between -90 and 90),
 destination_longitude numeric(10,7) not null check (destination_longitude between -180 and 180),
 currency_code text not null references public.currencies(code),
 estimated_fare_minor bigint check (estimated_fare_minor is null or estimated_fare_minor >= 0),
 final_fare_minor bigint check (final_fare_minor is null or final_fare_minor >= 0),
 currency_exponent smallint not null default 2 check (currency_exponent between 0 and 4),
 passenger_count smallint not null default 1 check (passenger_count between 1 and 8),
 requested_at timestamptz not null default now(), accepted_at timestamptz, completed_at timestamptz, cancelled_at timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index ride_requests_customer_idx on public.ride_requests(customer_user_id,created_at desc);
create index ride_requests_driver_idx on public.ride_requests(driver_user_id,status,created_at desc);
create index ride_requests_dispatch_idx on public.ride_requests(country_code,city_id,service_code,status,requested_at);
create table public.ride_status_events (
 id uuid primary key default gen_random_uuid(), ride_id uuid not null references public.ride_requests(id) on delete cascade,
 actor_user_id uuid references auth.users(id), previous_status text, new_status text not null, note text,
 created_at timestamptz not null default now()
);
create index ride_status_events_ride_idx on public.ride_status_events(ride_id,created_at);
create table public.driver_live_locations (
 driver_user_id uuid primary key references public.driver_profiles(user_id) on delete cascade,
 latitude numeric(10,7) not null check (latitude between -90 and 90),
 longitude numeric(10,7) not null check (longitude between -180 and 180),
 heading_degrees numeric(6,2) check (heading_degrees between 0 and 360),
 speed_mps numeric(7,2) check (speed_mps >= 0), recorded_at timestamptz not null default now()
);
alter table public.driver_profiles enable row level security;
alter table public.driver_vehicles enable row level security;
alter table public.ride_requests enable row level security;
alter table public.ride_status_events enable row level security;
alter table public.driver_live_locations enable row level security;
grant select,insert,update on public.driver_profiles to authenticated;
grant select,insert,update on public.driver_vehicles to authenticated;
grant select,insert on public.ride_requests to authenticated;
grant select on public.ride_status_events to authenticated;
grant select,insert,update on public.driver_live_locations to authenticated;
create policy "drivers read own driver profile" on public.driver_profiles for select to authenticated using ((select auth.uid())=user_id);
create policy "drivers create own driver profile" on public.driver_profiles for insert to authenticated with check ((select auth.uid())=user_id);
create policy "drivers update own driver profile" on public.driver_profiles for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
create policy "drivers manage own vehicles" on public.driver_vehicles for select to authenticated using ((select auth.uid())=driver_user_id);
create policy "drivers add own vehicles" on public.driver_vehicles for insert to authenticated with check ((select auth.uid())=driver_user_id);
create policy "drivers update own vehicles" on public.driver_vehicles for update to authenticated using ((select auth.uid())=driver_user_id) with check ((select auth.uid())=driver_user_id);
create policy "customers and assigned drivers read own rides" on public.ride_requests for select to authenticated using ((select auth.uid())=customer_user_id or (select auth.uid())=driver_user_id);
create policy "customers create own ride requests" on public.ride_requests for insert to authenticated with check ((select auth.uid())=customer_user_id and driver_user_id is null and status='requested');
create policy "ride participants read status history" on public.ride_status_events for select to authenticated using (exists(select 1 from public.ride_requests r where r.id=ride_id and ((select auth.uid())=r.customer_user_id or (select auth.uid())=r.driver_user_id)));
create policy "drivers read own live location" on public.driver_live_locations for select to authenticated using ((select auth.uid())=driver_user_id);
create policy "drivers publish own live location" on public.driver_live_locations for insert to authenticated with check ((select auth.uid())=driver_user_id);
create policy "drivers update own live location" on public.driver_live_locations for update to authenticated using ((select auth.uid())=driver_user_id) with check ((select auth.uid())=driver_user_id);
