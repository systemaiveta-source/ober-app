-- OBER global foundation
-- First schema layer: country/currency/service catalogs and identity onboarding.
-- All browser-facing tables have RLS enabled. Privileged role assignment stays server-side.

create table public.currencies (
  code text primary key check (code ~ '^[A-Z]{3}$'),
  name text not null,
  symbol text not null,
  minor_unit smallint not null default 2 check (minor_unit between 0 and 4),
  is_enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.countries (
  code char(2) primary key check (code ~ '^[A-Z]{2}$'),
  iso3 char(3) unique check (iso3 is null or iso3 ~ '^[A-Z]{3}$'),
  name text not null,
  default_currency_code text references public.currencies(code),
  default_locale text not null default 'en',
  default_timezone text,
  phone_calling_code text,
  is_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.cities (
  id uuid primary key default gen_random_uuid(),
  country_code char(2) not null references public.countries(code),
  name text not null,
  timezone text not null,
  currency_code text references public.currencies(code),
  is_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (country_code, name)
);

create table public.service_types (
  code text primary key check (code in ('taxi', 'moto_taxi', 'delivery', 'package')),
  name text not null,
  description text,
  is_enabled boolean not null default true,
  sort_order smallint not null default 0,
  created_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  phone_e164 text,
  country_code char(2) references public.countries(code),
  preferred_currency_code text references public.currencies(code),
  locale text not null default 'en',
  avatar_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_phone_e164_format check (
    phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{5,14}$'
  )
);

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('customer', 'driver', 'dispatcher', 'country_admin', 'city_admin', 'support_agent', 'finance_admin', 'super_admin')),
  country_code char(2) references public.countries(code),
  city_id uuid references public.cities(id),
  assigned_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (user_id, role, country_code, city_id)
);

create table public.driver_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  country_code char(2) not null references public.countries(code),
  city_id uuid references public.cities(id),
  requested_service text not null references public.service_types(code),
  status text not null default 'pending' check (status in ('pending', 'under_review', 'approved', 'rejected', 'suspended')),
  legal_name text,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id)
);

create index cities_country_enabled_idx on public.cities(country_code, is_enabled);
create index user_roles_user_idx on public.user_roles(user_id);
create index user_roles_scope_idx on public.user_roles(country_code, city_id, role);
create index driver_applications_user_idx on public.driver_applications(user_id, submitted_at desc);
create index driver_applications_review_idx on public.driver_applications(status, country_code, city_id);

alter table public.currencies enable row level security;
alter table public.countries enable row level security;
alter table public.cities enable row level security;
alter table public.service_types enable row level security;
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.driver_applications enable row level security;

grant select on public.currencies, public.countries, public.cities, public.service_types to anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select on public.user_roles to authenticated;
grant select, insert on public.driver_applications to authenticated;

create policy "enabled currencies are public"
  on public.currencies for select to anon, authenticated
  using (is_enabled);

create policy "enabled countries are public"
  on public.countries for select to anon, authenticated
  using (is_enabled);

create policy "enabled cities are public"
  on public.cities for select to anon, authenticated
  using (
    is_enabled and exists (
      select 1 from public.countries c
      where c.code = cities.country_code and c.is_enabled
    )
  );

create policy "enabled services are public"
  on public.service_types for select to anon, authenticated
  using (is_enabled);

create policy "users read own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

create policy "users create own profile"
  on public.profiles for insert to authenticated
  with check ((select auth.uid()) = id);

create policy "users update own profile"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy "users read own roles"
  on public.user_roles for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "users read own driver applications"
  on public.driver_applications for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "users submit own driver applications"
  on public.driver_applications for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and status = 'pending'
    and reviewed_at is null
    and reviewed_by is null
  );

insert into public.service_types (code, name, description, sort_order) values
  ('taxi', 'OBER Taxi', 'Passenger rides in cars and approved vehicles.', 10),
  ('moto_taxi', 'OBER Moto', 'Passenger rides on approved motorcycles.', 20),
  ('delivery', 'OBER Delivery', 'On-demand delivery of food and retail orders.', 30),
  ('package', 'OBER Envíos', 'Local and intercity parcel and document delivery.', 40)
on conflict (code) do nothing;
