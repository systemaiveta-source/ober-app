-- Consolidate overlapping permissive policies in Ober's dedicated Supabase project.
-- Applied on 2026-12-08 after reviewing the live pg_policies catalog.

drop policy if exists "profile update self" on public.ober_profiles;
drop policy if exists "profile admin update" on public.ober_profiles;
create policy "profile update self or admin" on public.ober_profiles
for update to authenticated
using (
  id = (select auth.uid())
  or exists (
    select 1 from public.ober_profiles as actor
    where actor.id = (select auth.uid())
      and actor.role = 'admin'::public.ober_role
  )
)
with check (
  id = (select auth.uid())
  or exists (
    select 1 from public.ober_profiles as actor
    where actor.id = (select auth.uid())
      and actor.role = 'admin'::public.ober_role
  )
);

drop policy if exists "driver profile admin manage" on public.ober_driver_profiles;
drop policy if exists "driver profile self manage" on public.ober_driver_profiles;
drop policy if exists "driver profile self update" on public.ober_driver_profiles;

create policy "driver profile insert self or admin" on public.ober_driver_profiles
for insert to authenticated
with check (
  user_id = (select auth.uid())
  or exists (
    select 1 from public.ober_profiles as actor
    where actor.id = (select auth.uid())
      and actor.role = 'admin'::public.ober_role
  )
);

create policy "driver profile update self or admin" on public.ober_driver_profiles
for update to authenticated
using (
  user_id = (select auth.uid())
  or exists (
    select 1 from public.ober_profiles as actor
    where actor.id = (select auth.uid())
      and actor.role = 'admin'::public.ober_role
  )
)
with check (
  user_id = (select auth.uid())
  or exists (
    select 1 from public.ober_profiles as actor
    where actor.id = (select auth.uid())
      and actor.role = 'admin'::public.ober_role
  )
);

create policy "driver profile delete self or admin" on public.ober_driver_profiles
for delete to authenticated
using (
  user_id = (select auth.uid())
  or exists (
    select 1 from public.ober_profiles as actor
    where actor.id = (select auth.uid())
      and actor.role = 'admin'::public.ober_role
  )
);

drop policy if exists "driver publish own location" on public.ober_driver_locations;
create policy "driver insert own location" on public.ober_driver_locations
for insert to authenticated
with check (
  driver_id = (select auth.uid())
  and exists (
    select 1 from public.ober_profiles as actor
    where actor.id = (select auth.uid())
      and actor.role in ('driver'::public.ober_role, 'courier'::public.ober_role)
  )
);

create policy "driver update own location" on public.ober_driver_locations
for update to authenticated
using (
  driver_id = (select auth.uid())
  and exists (
    select 1 from public.ober_profiles as actor
    where actor.id = (select auth.uid())
      and actor.role in ('driver'::public.ober_role, 'courier'::public.ober_role)
  )
)
with check (
  driver_id = (select auth.uid())
  and exists (
    select 1 from public.ober_profiles as actor
    where actor.id = (select auth.uid())
      and actor.role in ('driver'::public.ober_role, 'courier'::public.ober_role)
  )
);

create policy "driver delete own location" on public.ober_driver_locations
for delete to authenticated
using (
  driver_id = (select auth.uid())
  and exists (
    select 1 from public.ober_profiles as actor
    where actor.id = (select auth.uid())
      and actor.role in ('driver'::public.ober_role, 'courier'::public.ober_role)
  )
);
