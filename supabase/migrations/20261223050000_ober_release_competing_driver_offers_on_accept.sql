-- When a driver accepts one ride, atomically revoke any other still-pending
-- offers addressed to that same driver. Competing passenger requests remain
-- queued and the existing dispatch retry worker can offer them to another
-- eligible driver. This prevents a losing request from holding the winner's
-- driver session or dispatch slot until its passenger manually cancels.

create or replace function private.ober_close_competing_driver_ride_offers()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.status = 'accepted'
     and new.driver_user_id is not null
     and (
       old.status is distinct from new.status
       or old.driver_user_id is distinct from new.driver_user_id
     ) then
    update public.ride_dispatch_offers
       set status = 'cancelled',
           responded_at = now()
     where driver_user_id = new.driver_user_id
       and ride_id <> new.id
       and status = 'pending';
  end if;

  return new;
end;
$function$;

revoke all on function private.ober_close_competing_driver_ride_offers()
  from public, anon, authenticated;

drop trigger if exists ober_close_competing_driver_ride_offers
  on public.ride_requests;

create trigger ober_close_competing_driver_ride_offers
after update of status, driver_user_id
on public.ride_requests
for each row
execute function private.ober_close_competing_driver_ride_offers();

comment on function private.ober_close_competing_driver_ride_offers() is
  'Closes other pending driver offers in the same transaction when a driver accepts a ride; competing rides remain queued for normal dispatch retry.';
