-- OBER: one cancellation path for passengers and drivers.
--
-- Before this migration the cancellation rules lived in two places that
-- disagreed (private.transition_ober_ride only let the passenger cancel in
-- requested/searching; private.respond_ober_ride_offer also handled no_driver,
-- accepted and driver_arriving). Every entry point now delegates to
-- private.cancel_ober_ride, which is the only place that decides who may cancel
-- and performs the whole change in the caller's transaction.
--
-- Non-destructive: no table, column, row or grant is removed.

create or replace function private.cancel_ober_ride(
  p_actor_user_id uuid,
  p_ride_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ride public.ride_requests%rowtype;
  v_is_customer boolean;
  v_is_driver boolean;
  v_note text;
  v_closed_offers integer := 0;
  v_released integer := 0;
begin
  if p_actor_user_id is null or p_ride_id is null then
    raise exception 'Solicitud de cancelación no válida.' using errcode = '22023';
  end if;

  select * into v_ride
  from public.ride_requests
  where id = p_ride_id
  for update;

  if not found then
    raise exception 'No encontramos este viaje.' using errcode = 'P0002';
  end if;

  v_is_customer := v_ride.customer_user_id = p_actor_user_id;
  v_is_driver := v_ride.driver_user_id is not null and v_ride.driver_user_id = p_actor_user_id;

  if not (v_is_customer or v_is_driver) then
    raise exception 'No tienes autorización para cancelar este viaje.' using errcode = '42501';
  end if;

  -- A repeated tap or retry after a lost response must not fail or write twice.
  if v_ride.status = 'cancelled' then
    return jsonb_build_object(
      'ride_id', p_ride_id, 'previous_status', 'cancelled', 'status', 'cancelled',
      'already_cancelled', true, 'driver_released', false, 'offers_closed', 0
    );
  end if;

  if v_ride.status = 'in_progress' then
    raise exception 'El viaje ya inició y no se puede cancelar.' using errcode = '40001';
  end if;
  if v_ride.status = 'completed' then
    raise exception 'El viaje ya finalizó y no se puede cancelar.' using errcode = '40001';
  end if;

  if v_is_customer then
    if v_ride.status not in ('requested','searching','no_driver','accepted','driver_arriving') then
      raise exception 'Este viaje ya no se puede cancelar.' using errcode = '40001';
    end if;
    v_note := case when v_ride.driver_user_id is null
      then 'customer_cancelled'
      else 'customer_cancelled_after_driver_acceptance' end;
  else
    if v_ride.status not in ('accepted','driver_arriving') then
      raise exception 'El conductor solo puede cancelar antes de iniciar el viaje.' using errcode = '40001';
    end if;
    v_note := 'driver_cancelled';
  end if;

  update public.ride_requests
     set status = 'cancelled', cancelled_at = now(), updated_at = now()
   where id = p_ride_id;

  update public.ride_dispatch_offers
     set status = 'cancelled', responded_at = now()
   where ride_id = p_ride_id and status = 'pending';
  get diagnostics v_closed_offers = row_count;

  -- Release the assigned driver only if this ride was what kept them busy:
  -- never override paused/offline, and never free a driver who still has
  -- another active ride.
  if v_ride.driver_user_id is not null then
    update public.driver_profiles dp
       set availability_status = 'available', updated_at = now()
     where dp.user_id = v_ride.driver_user_id
       and dp.availability_status = 'on_trip'
       and not exists (
         select 1 from public.ride_requests other
         where other.driver_user_id = v_ride.driver_user_id
           and other.id <> p_ride_id
           and other.status in ('accepted','driver_arriving','in_progress')
       );
    get diagnostics v_released = row_count;
  end if;

  insert into public.ride_status_events
    (ride_id, actor_user_id, previous_status, new_status, note)
  values
    (p_ride_id, p_actor_user_id, v_ride.status, 'cancelled', v_note);

  return jsonb_build_object(
    'ride_id', p_ride_id,
    'previous_status', v_ride.status,
    'status', 'cancelled',
    'already_cancelled', false,
    'driver_released', v_released > 0,
    'offers_closed', v_closed_offers
  );
end;
$function$;

revoke all on function private.cancel_ober_ride(uuid,uuid) from public, anon, authenticated;

-- Offer responses (accept/decline) are unchanged; cancel now delegates.
create or replace function private.respond_ober_ride_offer(
  p_actor_user_id uuid,
  p_ride_id uuid,
  p_action text,
  p_vehicle_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_offer public.ride_dispatch_offers%rowtype;
  v_result jsonb;
begin
  if p_action = 'decline' then
    update public.ride_dispatch_offers
       set status = 'declined', responded_at = now()
     where ride_id = p_ride_id
       and driver_user_id = p_actor_user_id
       and status = 'pending'
       and expires_at > now()
    returning * into v_offer;

    if not found then
      raise exception 'This driver offer has expired or is no longer available.' using errcode = '40001';
    end if;

    perform private.ober_offer_next_driver(p_ride_id);
    return jsonb_build_object(
      'ride_id', p_ride_id,
      'status', 'declined',
      'next_driver_search_started', true
    );
  end if;

  if p_action = 'accept' then
    select * into v_offer
    from public.ride_dispatch_offers
    where ride_id = p_ride_id
      and driver_user_id = p_actor_user_id
      and status = 'pending'
      and expires_at > now()
    for update;

    if not found then
      raise exception 'This driver offer has expired or is no longer available.' using errcode = '40001';
    end if;

    v_result := private.transition_ober_ride(
      p_actor_user_id, p_ride_id, p_action, p_vehicle_id
    );

    update public.ride_dispatch_offers
       set status = 'accepted', responded_at = now()
     where id = v_offer.id;

    update public.ride_dispatch_offers
       set status = 'cancelled', responded_at = now()
     where ride_id = p_ride_id
       and id <> v_offer.id
       and status = 'pending';

    return v_result;
  end if;

  if p_action = 'cancel' then
    return private.cancel_ober_ride(p_actor_user_id, p_ride_id);
  end if;

  return private.transition_ober_ride(
    p_actor_user_id, p_ride_id, p_action, p_vehicle_id
  );
end;
$function$;

revoke all on function private.respond_ober_ride_offer(uuid,uuid,text,uuid) from public, anon, authenticated;

-- State machine for accept/arrive/start/complete is unchanged; its old,
-- narrower cancel branch is replaced by a delegation so no second rule exists.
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
    -- Single cancellation path: never duplicate the rules here.
    return private.cancel_ober_ride(p_actor_user_id, p_ride_id);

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

revoke all on function private.transition_ober_ride(uuid,uuid,text,uuid) from public, anon, authenticated;

-- Re-assert the only public entry point used by the transition-ride Edge
-- Function: service_role only, routed through the offer-aware function.
create or replace function public.transition_ober_ride(
  p_actor_user_id uuid,
  p_ride_id uuid,
  p_action text,
  p_vehicle_id uuid default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select private.respond_ober_ride_offer(
    p_actor_user_id, p_ride_id, p_action, p_vehicle_id
  );
$function$;

revoke all on function public.transition_ober_ride(uuid,uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.transition_ober_ride(uuid,uuid,text,uuid) to service_role;
