-- Ober service state-transition guard.
-- Applied to the dedicated Supabase project xttnnyykvhbajfkqjuxx on 2026-12-08.
-- Keeps customers from changing driver/status data and prevents unverified drivers
-- from claiming work. Dispatchers/admins retain operational override access.

create or replace function public.ober_guard_service_transition()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  actor_role public.ober_role;
  driver_verified boolean;
  driver_available boolean;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select role into actor_role
  from public.ober_profiles
  where id = auth.uid();

  if actor_role in ('admin', 'dispatcher') then
    return new;
  end if;

  if old.customer_id = auth.uid() then
    if old.status <> 'requested'
       or new.status <> 'cancelled'
       or new.driver_id is distinct from old.driver_id
       or (to_jsonb(new) - array['status','cancelled_at','updated_at']) is distinct from
          (to_jsonb(old) - array['status','cancelled_at','updated_at']) then
      raise exception 'Customers may only cancel their own pending requests';
    end if;
    new.cancelled_at := coalesce(new.cancelled_at, now());
    return new;
  end if;

  if actor_role not in ('driver', 'courier') then
    raise exception 'Only assigned drivers or dispatchers may update a service';
  end if;

  if old.driver_id is null then
    if new.driver_id is distinct from auth.uid()
       or old.status <> 'requested'
       or new.status <> 'accepted' then
      raise exception 'A driver may only accept an unassigned pending request';
    end if;

    select is_verified, is_available
      into driver_verified, driver_available
    from public.ober_driver_profiles
    where user_id = auth.uid();

    if coalesce(driver_verified, false) is not true
       or coalesce(driver_available, false) is not true then
      raise exception 'Driver must be verified and available before accepting requests';
    end if;
  else
    if old.driver_id <> auth.uid()
       or new.driver_id is distinct from old.driver_id
       or not (
         (old.status = 'accepted' and new.status = 'arriving') or
         (old.status = 'arriving' and new.status = 'in_progress') or
         (old.status = 'in_progress' and new.status = 'completed')
       ) then
      raise exception 'Invalid service status transition for this driver';
    end if;
  end if;

  if (to_jsonb(new) - array['status','driver_id','accepted_at','started_at','completed_at','updated_at']) is distinct from
     (to_jsonb(old) - array['status','driver_id','accepted_at','started_at','completed_at','updated_at']) then
    raise exception 'Service details cannot be changed during driver status updates';
  end if;

  return new;
end;
$$;

drop trigger if exists ober_service_transition_guard on public.ober_service_requests;
create trigger ober_service_transition_guard
before update on public.ober_service_requests
for each row execute function public.ober_guard_service_transition();

revoke all on function public.ober_guard_service_transition() from public, anon, authenticated;
