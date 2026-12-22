-- Ober Corporativo: asignación directa de una empresa a un usuario administrador.
-- La empresa y su administrador se crean desde el panel global de Ober.
-- No se habilita el registro público ni se concede acceso mediante user_roles.
create table if not exists public.ober_corporate_companies (
  id uuid primary key default gen_random_uuid(),
  company_name text not null,
  legal_name text,
  tax_id text,
  country_code char(2) not null references public.countries(code),
  admin_user_id uuid not null unique references auth.users(id) on delete restrict,
  admin_email text not null,
  admin_name text,
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ober_corporate_company_name_length check (char_length(btrim(company_name)) between 2 and 160),
  constraint ober_corporate_legal_name_length check (legal_name is null or char_length(btrim(legal_name)) between 2 and 200),
  constraint ober_corporate_tax_id_length check (tax_id is null or char_length(btrim(tax_id)) between 3 and 80),
  constraint ober_corporate_admin_email_length check (char_length(btrim(admin_email)) between 5 and 254),
  constraint ober_corporate_admin_name_length check (admin_name is null or char_length(btrim(admin_name)) between 2 and 160)
);
create unique index if not exists ober_corporate_companies_admin_email_idx
  on public.ober_corporate_companies (lower(admin_email));
create index if not exists ober_corporate_companies_country_status_idx
  on public.ober_corporate_companies (country_code, status, created_at desc);
alter table public.ober_corporate_companies enable row level security;
revoke all on table public.ober_corporate_companies from anon, authenticated;
grant select on table public.ober_corporate_companies to authenticated;
grant all on table public.ober_corporate_companies to service_role;
drop policy if exists "ober global admins read corporate companies" on public.ober_corporate_companies;
create policy "ober global admins read corporate companies"
  on public.ober_corporate_companies for select to authenticated
  using (public.ober_is_admin());
drop policy if exists "corporate admins read only assigned company" on public.ober_corporate_companies;
create policy "corporate admins read only assigned company"
  on public.ober_corporate_companies for select to authenticated
  using (admin_user_id = (select auth.uid()));
create or replace function public.ober_is_corporate_admin(p_company_id uuid default null)
returns boolean language sql stable set search_path = public, auth
as $function$
  select exists (
    select 1 from public.ober_corporate_companies c
    where c.admin_user_id = auth.uid()
      and (p_company_id is null or c.id = p_company_id)
  );
$function$;
revoke all on function public.ober_is_corporate_admin(uuid) from public, anon;
grant execute on function public.ober_is_corporate_admin(uuid) to authenticated, service_role;
comment on table public.ober_corporate_companies is
  'Ober corporate companies; each company is assigned to exactly one authenticated corporate administrator.';
comment on function public.ober_is_corporate_admin(uuid) is
  'Returns true when a corporate company is assigned to auth.uid(), including suspended companies so the account remains isolated in its corporate workspace.';
