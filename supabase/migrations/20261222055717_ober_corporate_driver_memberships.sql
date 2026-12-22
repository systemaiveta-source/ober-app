-- Ober Corporativo: invitations and consent-based membership for existing drivers.
create table if not exists public.ober_corporate_driver_memberships (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.ober_corporate_companies(id) on delete restrict,
  driver_user_id uuid not null references auth.users(id) on delete restrict,
  invited_by uuid not null references auth.users(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending','active','rejected','revoked')),
  invited_at timestamptz not null default now(),
  responded_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint ober_corporate_driver_membership_response_check
    check ((status = 'pending' and responded_at is null) or (status <> 'pending' and responded_at is not null))
);

-- A driver may belong to only one company at a time, including while an invitation is pending.
create unique index if not exists ober_corporate_driver_one_open_membership_idx
  on public.ober_corporate_driver_memberships(driver_user_id)
  where status in ('pending','active');
create unique index if not exists ober_corporate_driver_company_membership_idx
  on public.ober_corporate_driver_memberships(company_id, driver_user_id);
create index if not exists ober_corporate_driver_company_status_idx
  on public.ober_corporate_driver_memberships(company_id, status, invited_at desc);

alter table public.ober_corporate_driver_memberships enable row level security;
revoke all on public.ober_corporate_driver_memberships from anon, authenticated;
grant select, update(status) on public.ober_corporate_driver_memberships to authenticated;
grant all on public.ober_corporate_driver_memberships to service_role;

drop policy if exists "corporate drivers and company admins read own memberships" on public.ober_corporate_driver_memberships;
create policy "corporate drivers and company admins read own memberships"
  on public.ober_corporate_driver_memberships for select to authenticated
  using (
    driver_user_id = (select auth.uid())
    or exists (
      select 1 from public.ober_corporate_companies c
      where c.id = company_id and c.admin_user_id = (select auth.uid())
    )
    or public.ober_is_admin()
  );

drop policy if exists "drivers respond to their own pending corporate invitation" on public.ober_corporate_driver_memberships;
create policy "drivers respond to their own pending corporate invitation"
  on public.ober_corporate_driver_memberships for update to authenticated
  using (driver_user_id = (select auth.uid()) and status = 'pending')
  with check (
    driver_user_id = (select auth.uid())
    and status in ('active','rejected')
    and responded_at is not null
  );

drop policy if exists "company admins revoke pending corporate invitations" on public.ober_corporate_driver_memberships;
create policy "company admins revoke pending corporate invitations"
  on public.ober_corporate_driver_memberships for update to authenticated
  using (
    status = 'pending'
    and exists (
      select 1 from public.ober_corporate_companies c
      where c.id = company_id and c.admin_user_id = (select auth.uid()) and c.status = 'active'
    )
  )
  with check (
    status = 'revoked'
    and responded_at is not null
    and exists (
      select 1 from public.ober_corporate_companies c
      where c.id = company_id and c.admin_user_id = (select auth.uid())
    )
  );

-- Corporate administrators can inspect only the profiles, vehicles and current GPS
-- of drivers who have explicitly accepted membership in their own active company.
drop policy if exists "corporate admins read accepted member driver profiles" on public.driver_profiles;
create policy "corporate admins read accepted member driver profiles"
  on public.driver_profiles for select to authenticated
  using (
    exists (
      select 1
      from public.ober_corporate_driver_memberships m
      join public.ober_corporate_companies c on c.id = m.company_id
      where m.driver_user_id = driver_profiles.user_id
        and m.status = 'active'
        and c.admin_user_id = (select auth.uid())
        and c.status = 'active'
    )
  );

drop policy if exists "corporate admins read accepted member vehicles" on public.driver_vehicles;
create policy "corporate admins read accepted member vehicles"
  on public.driver_vehicles for select to authenticated
  using (
    exists (
      select 1
      from public.ober_corporate_driver_memberships m
      join public.ober_corporate_companies c on c.id = m.company_id
      where m.driver_user_id = driver_vehicles.driver_user_id
        and m.status = 'active'
        and c.admin_user_id = (select auth.uid())
        and c.status = 'active'
    )
  );

drop policy if exists "corporate admins read accepted member live locations" on public.driver_live_locations;
create policy "corporate admins read accepted member live locations"
  on public.driver_live_locations for select to authenticated
  using (
    exists (
      select 1
      from public.ober_corporate_driver_memberships m
      join public.ober_corporate_companies c on c.id = m.company_id
      where m.driver_user_id = driver_live_locations.driver_user_id
        and m.status = 'active'
        and c.admin_user_id = (select auth.uid())
        and c.status = 'active'
    )
  );

comment on table public.ober_corporate_driver_memberships is
  'Consent-based association of existing Ober driver accounts to one corporate company; no duplicate driver accounts.';
