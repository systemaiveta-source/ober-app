create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create or replace function private.transition_ober_ride(
  p_actor_user_id uuid,
  p_ride_id uuid,
  p_action text,
  p_vehicle_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_ride public.ride_requests%rowtype;
  v_driver public.driver_profiles%rowtype;
  v_vehicle public.driver_vehicles%rowtype;
  v_new_status text;
  v_previous_status text;
begin
  if p_actor_user_id is null or p_ride_id is null or p_action not in ('accept','arrive','start','complete','cancel') then
    raise exception 'Invalid ride transition request' using errcode = '22023';
  end if;
  select * into v_ride from public.ride_requests where id = p_ride_id for update;
  if not found then raise exception 'Ride not found' using errcode = 'P0002'; end if;
  v_previous_status := v_ride.status;

  if p_action = 'accept' then
    if v_ride.status not in ('requested','searching') or v_ride.driver_user_id is not null then
      raise exception 'Ride is no longer available' using errcode = '40001';
    end if;
    select * into v_driver from public.driver_profiles
    where user_id = p_actor_user_id and onboarding_status = 'approved'
      and availability_status = 'available' and country_code = v_ride.country_code
      and (city_id is null or v_ride.city_id is null or city_id = v_ride.city_id)
    for update;
    if not found then raise exception 'Driver is not approved or available in this market' using errcode = '42501'; end if;
    select * into v_vehicle from public.driver_vehicles
    where id = p_vehicle_id and driver_user_id = p_actor_user_id
      and service_code = v_ride.service_code and verification_status = 'approved'
      and is_active = true and (registration_country is null or registration_country = v_ride.country_code);
    if not found then raise exception 'No approved active vehicle matches this ride' using errcode = '42501'; end if;
    if exists (select 1 from public.ride_requests where driver_user_id = p_actor_user_id and status in ('accepted','driver_arriving','in_progress')) then
      raise exception 'Driver already has an active ride' using errcode = '40001';
    end if;
    v_new_status := 'accepted';
    update public.ride_requests set driver_user_id = p_actor_user_id, vehicle_id = v_vehicle.id,
      status = v_new_status, accepted_at = now(), updated_at = now() where id = p_ride_id;
    update public.driver_profiles set availability_status = 'on_trip', updated_at = now() where user_id = p_actor_user_id;

  elsif p_action = 'cancel' then
    if p_actor_user_id = v_ride.customer_user_id then
      if v_ride.status not in ('requested','searching') then
        raise exception 'Customer can only cancel before driver acceptance' using errcode = '42501';
      end if;
    elsif p_actor_user_id = v_ride.driver_user_id then
      if v_ride.status not in ('accepted','driver_arriving') then
        raise exception 'Driver cannot cancel at this ride stage' using errcode = '42501';
      end if;
      update public.driver_profiles set availability_status = 'available', updated_at = now() where user_id = p_actor_user_id;
    else
      raise exception 'Not authorized to cancel this ride' using errcode = '42501';
    end if;
    v_new_status := 'cancelled';
    update public.ride_requests set status = v_new_status, cancelled_at = now(), updated_at = now() where id = p_ride_id;

  else
    if p_actor_user_id <> v_ride.driver_user_id then raise exception 'Only the assigned driver can change this ride' using errcode = '42501'; end if;
    if p_action = 'arrive' and v_ride.status = 'accepted' then
      v_new_status := 'driver_arriving';
    elsif p_action = 'start' and v_ride.status = 'driver_arriving' then
      v_new_status := 'in_progress';
    elsif p_action = 'complete' and v_ride.status = 'in_progress' then
      v_new_status := 'completed';
      update public.ride_requests set status = v_new_status, final_fare_minor = estimated_fare_minor,
        completed_at = now(), updated_at = now() where id = p_ride_id;
      update public.driver_profiles set availability_status = 'available',
        completed_trips = completed_trips + 1, updated_at = now() where user_id = p_actor_user_id;
    else
      raise exception 'Invalid ride status transition' using errcode = '40001';
    end if;
    if p_action <> 'complete' then
      update public.ride_requests set status = v_new_status, updated_at = now() where id = p_ride_id;
    end if;
  end if;

  insert into public.ride_status_events (ride_id, actor_user_id, previous_status, new_status, note)
  values (p_ride_id, p_actor_user_id, v_previous_status, v_new_status, p_action);
  return jsonb_build_object('ride_id', p_ride_id, 'previous_status', v_previous_status, 'status', v_new_status);
end;
$$;