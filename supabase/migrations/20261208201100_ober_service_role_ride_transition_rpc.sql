create or replace function public.transition_ober_ride(
  p_actor_user_id uuid,
  p_ride_id uuid,
  p_action text,
  p_vehicle_id uuid default null
) returns jsonb
language sql
security invoker
set search_path = pg_catalog, public, private
as $$
  select private.transition_ober_ride(p_actor_user_id, p_ride_id, p_action, p_vehicle_id);
$$;
revoke all on function public.transition_ober_ride(uuid,uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.transition_ober_ride(uuid,uuid,text,uuid) to service_role;