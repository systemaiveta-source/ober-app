-- Ober privilege guards for the dedicated Supabase project.
-- Applied to xttnnyykvhbajfkqjuxx on 2026-12-08.
-- Prevents self-promotion to admin and self-approval as a driver.
-- The private schema is not exposed through the Supabase Data API.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.ober_guard_profile_role_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  actor_role public.ober_role;
begin
  if actor_id is null then
    raise exception 'Authentication required';
  end if;

  select p.role into actor_role
  from public.ober_profiles as p
  where p.id = actor_id;

  if new.role is distinct from old.role
     and actor_role is distinct from 'admin'::public.ober_role then
    raise exception 'Only an Ober administrator may change account roles';
  end if;

  return new;
end;
$$;

revoke all on function private.ober_guard_profile_role_change() from public, anon, authenticated;
drop trigger if exists ober_profile_role_guard on public.ober_profiles;
create trigger ober_profile_role_guard
before update of role on public.ober_profiles
for each row execute function private.ober_guard_profile_role_change();

create or replace function private.ober_guard_driver_verification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  actor_role public.ober_role;
begin
  if actor_id is null then
    raise exception 'Authentication required';
  end if;

  select p.role into actor_role
  from public.ober_profiles as p
  where p.id = actor_id;

  if actor_role is distinct from 'admin'::public.ober_role then
    if actor_role not in ('driver'::public.ober_role, 'courier'::public.ober_role) then
      raise exception 'Only an approved driver or an administrator may manage a driver profile';
    end if;

    if tg_op = 'INSERT' then
      if new.is_verified is true or new.rating is distinct from 5.00::numeric then
        raise exception 'Drivers cannot self-verify or assign their own rating';
      end if;
    else
      if new.is_verified is distinct from old.is_verified then
        raise exception 'Only an Ober administrator may verify a driver';
      end if;
      if new.rating is distinct from old.rating then
        raise exception 'Only an Ober administrator may change driver ratings';
      end if;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.ober_guard_driver_verification() from public, anon, authenticated;
drop trigger if exists ober_driver_verification_guard on public.ober_driver_profiles;
create trigger ober_driver_verification_guard
before insert or update on public.ober_driver_profiles
for each row execute function private.ober_guard_driver_verification();

drop policy if exists "profile admin update" on public.ober_profiles;
create policy "profile admin update" on public.ober_profiles
for update to authenticated
using (
  exists (
    select 1 from public.ober_profiles as actor
    where actor.id = (select auth.uid())
      and actor.role = 'admin'::public.ober_role
  )
)
with check (
  exists (
    select 1 from public.ober_profiles as actor
    where actor.id = (select auth.uid())
      and actor.role = 'admin'::public.ober_role
  )
);
