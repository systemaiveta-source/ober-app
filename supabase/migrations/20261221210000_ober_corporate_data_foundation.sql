-- Ober Corporativo: base de datos inicial.
-- Esta migración se prepara en GitHub; NO se ejecuta en producción desde este cambio.

create table if not exists public.ober_corporate_companies (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  company_name text not null,
  legal_name text,
  tax_id text,
  contact_name text not null,
  contact_email text not null,
  contact_phone text,
  country_code char(2) not null references public.countries(code),
  address text,
  status text not null default 'pending'
    check (status in ('pending', 'under_review', 'approved', 'rejected', 'suspended')),
  review_notes text,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ober_corporate_company_name_length check (char_length(btrim(company_name)) between 2 and 160),
  constraint ober_corporate_legal_name_length check (legal_name is null or char_length(legal_name) <= 200),
  constraint ober_corporate_contact_name_length check (char_length(btrim(contact_name)) between 2 and 160),
  constraint ober_corporate_contact_email_length check (char_length(btrim(contact_email)) between 5 and 254),
  constraint ober_corporate_tax_id_length check (tax_id is null or char_length(btrim(tax_id)) between 3 and 80),
  constraint ober_corporate_address_length check (address is null or char_length(address) <= 500),
  constraint ober_corporate_review_notes_length check (review_notes is null or char_length(review_notes) <= 2000)
);

create index if not exists ober_corporate_companies_status_created_idx
  on public.ober_corporate_companies (status, created_at desc);
create index if not exists ober_corporate_companies_owner_created_idx
  on public.ober_corporate_companies (owner_user_id, created_at desc);

create table if not exists public.ober_corporate_audit (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.ober_corporate_companies(id) on delete restrict,
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  previous_status text,
  new_status text not null
    check (new_status in ('under_review', 'approved', 'rejected', 'suspended')),
  reason text,
  created_at timestamptz not null default now(),
  constraint ober_corporate_audit_reason_length check (reason is null or char_length(reason) <= 2000)
);

create index if not exists ober_corporate_audit_company_created_idx
  on public.ober_corporate_audit (company_id, created_at desc);

alter table public.ober_corporate_companies enable row level security;
alter table public.ober_corporate_audit enable row level security;

-- PostgreSQL no concede automáticamente privilegios de tabla a authenticated.
-- Otorgar solo las operaciones necesarias y mantener el control efectivo en RLS.
revoke all on table public.ober_corporate_companies from anon, authenticated;
revoke all on table public.ober_corporate_audit from anon, authenticated;
grant select, insert on table public.ober_corporate_companies to authenticated;
grant select on table public.ober_corporate_audit to authenticated;
grant all on table public.ober_corporate_companies to service_role;
grant all on table public.ober_corporate_audit to service_role;

drop policy if exists "corporate owners read own companies" on public.ober_corporate_companies;
create policy "corporate owners read own companies"
  on public.ober_corporate_companies for select to authenticated
  using (owner_user_id = (select auth.uid()));

drop policy if exists "corporate admins read all companies" on public.ober_corporate_companies;
create policy "corporate admins read all companies"
  on public.ober_corporate_companies for select to authenticated
  using (public.ober_is_admin());

drop policy if exists "users submit own corporate applications" on public.ober_corporate_companies;
create policy "users submit own corporate applications"
  on public.ober_corporate_companies for insert to authenticated
  with check (
    owner_user_id = (select auth.uid())
    and status = 'pending'
    and reviewed_at is null
    and reviewed_by is null
  );

drop policy if exists "corporate owners read own audit" on public.ober_corporate_audit;
create policy "corporate owners read own audit"
  on public.ober_corporate_audit for select to authenticated
  using (
    exists (
      select 1
      from public.ober_corporate_companies c
      where c.id = ober_corporate_audit.company_id
        and c.owner_user_id = (select auth.uid())
    )
  );

drop policy if exists "corporate admins read all audit" on public.ober_corporate_audit;
create policy "corporate admins read all audit"
  on public.ober_corporate_audit for select to authenticated
  using (public.ober_is_admin());

create or replace function public.ober_admin_set_corporate_company_status(
  p_company_id uuid,
  p_new_status text,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public, auth
as $function$
declare
  v_company public.ober_corporate_companies%rowtype;
begin
  if auth.uid() is null or not public.ober_is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if p_new_status is null or p_new_status not in ('under_review', 'approved', 'rejected', 'suspended') then
    raise exception 'Invalid corporate status' using errcode = '22023';
  end if;

  if p_reason is not null and char_length(p_reason) > 2000 then
    raise exception 'Review reason is too long' using errcode = '22023';
  end if;

  select * into v_company
  from public.ober_corporate_companies
  where id = p_company_id
  for update;

  if not found then
    raise exception 'Corporate company not found' using errcode = 'P0002';
  end if;

  if not (
    (v_company.status = 'pending' and p_new_status in ('under_review', 'approved', 'rejected'))
    or (v_company.status = 'under_review' and p_new_status in ('approved', 'rejected'))
    or (v_company.status = 'approved' and p_new_status = 'suspended')
    or (v_company.status = 'suspended' and p_new_status = 'approved')
  ) then
    raise exception 'Invalid corporate status transition' using errcode = '22023';
  end if;

  update public.ober_corporate_companies
  set status = p_new_status,
      review_notes = p_reason,
      reviewed_at = now(),
      reviewed_by = auth.uid(),
      updated_at = now()
  where id = p_company_id;

  insert into public.ober_corporate_audit (
    company_id, actor_user_id, previous_status, new_status, reason
  ) values (
    p_company_id, auth.uid(), v_company.status, p_new_status, p_reason
  );
end;
$function$;

revoke all on function public.ober_admin_set_corporate_company_status(uuid, text, text) from public;
grant execute on function public.ober_admin_set_corporate_company_status(uuid, text, text) to authenticated;

comment on table public.ober_corporate_companies is
  'Company affiliation requests and approved corporate accounts for Ober; approval is required before corporate access.';
comment on table public.ober_corporate_audit is
  'Append-only history of administrative corporate company status decisions.';
