-- Ober Corporativo: private company ownership and driver membership.
-- This migration adds an isolated administrative layer; it does not change ride dispatch.

create table if not exists public.corporate_companies (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  company_name text not null check (char_length(btrim(company_name)) between 2 and 120),
  country_code character(2) not null references public.countries(code),
  city_name text not null check (char_length(btrim(city_name)) between 2 and 120),
  contact_phone text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint corporate_companies_one_per_owner unique (owner_user_id)
);

create table if not exists public.corporate_company_drivers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.corporate_companies(id) on delete cascade,
  driver_user_id uuid not null references auth.users(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint corporate_company_drivers_unique_pair unique (company_id, driver_user_id),
  constraint corporate_company_drivers_exclusive_driver unique (driver_user_id)
);

create index if not exists corporate_company_drivers_company_idx
  on public.corporate_company_drivers(company_id, created_at desc);

alter table public.corporate_companies enable row level security;
alter table public.corporate_company_drivers enable row level security;

drop policy if exists "Corporate owners read their company" on public.corporate_companies;
create policy "Corporate owners read their company"
  on public.corporate_companies for select to authenticated
  using (owner_user_id = (select auth.uid()));

drop policy if exists "Corporate owners read their fleet membership" on public.corporate_company_drivers;
create policy "Corporate owners read their fleet membership"
  on public.corporate_company_drivers for select to authenticated
  using (
    exists (
      select 1
      from public.corporate_companies c
      where c.id = corporate_company_drivers.company_id
        and c.owner_user_id = (select auth.uid())
        and c.is_active = true
    )
  );

revoke all on public.corporate_companies from anon, authenticated;
revoke all on public.corporate_company_drivers from anon, authenticated;
grant select on public.corporate_companies to authenticated;
grant select on public.corporate_company_drivers to authenticated;

comment on table public.corporate_companies is
  'Ober Corporativo company accounts. Company management is performed through the authenticated corporate-fleet Edge Function.';
comment on table public.corporate_company_drivers is
  'Approved Ober driver accounts assigned to one corporate fleet. No ride-dispatch behavior is changed.';
