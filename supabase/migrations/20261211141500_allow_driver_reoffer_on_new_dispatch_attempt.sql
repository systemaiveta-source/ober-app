-- A driver can be offered the same ride again only in a later dispatch attempt.
-- Keep duplicate offers prevented within a single attempt.
alter table public.ride_dispatch_offers
  drop constraint if exists ride_dispatch_offers_ride_id_driver_user_id_key;

alter table public.ride_dispatch_offers
  add constraint ride_dispatch_offers_ride_attempt_driver_key
  unique (ride_id, dispatch_attempt, driver_user_id);

-- The retry endpoint is called through the authenticated Edge Function only.
revoke all on function public.ober_retry_no_driver_ride(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ober_retry_no_driver_ride(uuid, uuid) to service_role;
