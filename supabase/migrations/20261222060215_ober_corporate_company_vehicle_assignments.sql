create table if not exists public.ober_corporate_company_vehicles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.ober_corporate_companies(id) on delete restrict,
  driver_user_id uuid not null references auth.users(id) on delete restrict,
  vehicle_id uuid not null references public.driver_vehicles(id) on delete restrict,
  assigned_by uuid not null references auth.users(id) on delete restrict,
  status text not null default 'active' check (status in ('active','revoked')),
  assigned_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint ober_corporate_company_vehicle_revoked_check
    check ((status = 'active' and revoked_at is null) or (status = 'revoked' and revoked_at is not null))
);

create unique index if not exists ober_corporate_company_vehicle_one_active_idx
  on public.ober_corporate_company_vehicles(vehicle_id) where status = 'active';
create index if not exists ober_corporate_company_vehicle_company_idx
  on public.ober_corporate_company_vehicles(company_id,status,assigned_at desc);

create or replace function public.ober_validate_corporate_company_vehicle()
returns trigger
language plpgsql
set search_path = public
as $function$
declare
  actual_driver uuid;
  membership_ok boolean;
begin
  if new.status = 'active' then
    select v.driver_user_id into actual_driver
    from public.driver_vehicles v
    where v.id = new.vehicle_id and v.is_active = true and v.verification_status = 'approved';
    if actual_driver is null or actual_driver <> new.driver_user_id then
      raise exception 'Vehicle must be an approved active vehicle owned by the selected driver.';
    end if;
    select exists (
      select 1 from public.ober_corporate_driver_memberships m
      join public.ober_corporate_companies c on c.id = m.company_id
      where m.company_id = new.company_id and m.driver_user_id = new.driver_user_id
        and m.status = 'active' and c.status = 'active'
    ) into membership_ok;
    if not membership_ok then
      raise exception 'Driver must accept membership in the active company before vehicle assignment.';
    end if;
  end if;
  if new.status = 'revoked' and new.revoked_at is null then
    new.revoked_at := now();
  end if;
  return new;
end;
$function$;

drop trigger if exists ober_validate_corporate_company_vehicle on public.ober_corporate_company_vehicles;
create trigger ober_validate_corporate_company_vehicle
before insert or update on public.ober_corporate_company_vehicles
for each row execute function public.ober_validate_corporate_company_vehicle();

alter table public.ober_corporate_company_vehicles enable row level security;
revoke all on public.ober_corporate_company_vehicles from anon,authenticated;
grant select on public.ober_corporate_company_vehicles to authenticated;
grant all on public.ober_corporate_company_vehicles to service_role;

drop policy if exists "corporate admins and drivers read own company vehicle assignments" on public.ober_corporate_company_vehicles;
create policy "corporate admins and drivers read own company vehicle assignments"
  on public.ober_corporate_company_vehicles for select to authenticated
  using (
    driver_user_id = (select auth.uid())
    or exists (
      select 1 from public.ober_corporate_companies c
      where c.id = company_id and c.admin_user_id = (select auth.uid())
    )
    or public.ober_is_admin()
  );

revoke all on function public.ober_validate_corporate_company_vehicle() from public,anon,authenticated;
grant execute on function public.ober_validate_corporate_company_vehicle() to service_role;
comment on table public.ober_corporate_company_vehicles is
  'Explicit assignment of an existing approved driver vehicle to one corporate fleet; does not transfer ownership.';
