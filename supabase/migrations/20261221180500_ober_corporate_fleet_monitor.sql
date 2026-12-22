-- Ober Corporativo, Etapa 1: registro y perfil privado de empresa.
-- No crea relaciones con conductores ni modifica viajes, GPS o despacho.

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

alter table public.corporate_companies enable row level security;

drop policy if exists "Corporate owners read their company" on public.corporate_companies;
create policy "Corporate owners read their company"
  on public.corporate_companies for select to authenticated
  using (owner_user_id = (select auth.uid()));

revoke all on public.corporate_companies from anon, authenticated;
grant select on public.corporate_companies to authenticated;

comment on table public.corporate_companies is
  'Ober Corporativo stage 1: company account ownership and private admin profile only.';
