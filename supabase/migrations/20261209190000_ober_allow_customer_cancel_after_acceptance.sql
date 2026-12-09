-- Allow a passenger to cancel an assigned ride until the driver starts the trip.
-- Keep cancellation unavailable once the ride is in progress.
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
  v_ride public.ride_requests%rowtype;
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
    select * into v_ride
    from public.ride_requests
    where id = p_ride_id and customer_user_id = p_actor_user_id
    for update;

    if found and v_ride.status in ('requested','searching','no_driver') then
      update public.ride_dispatch_offers
         set status = 'cancelled', responded_at = now()
       where ride_id = p_ride_id and status = 'pending';

      if v_ride.status = 'no_driver' then
        update public.ride_requests
           set status = 'cancelled', cancelled_at = now(), updated_at = now()
         where id = p_ride_id;
        insert into public.ride_status_events
          (ride_id, actor_user_id, previous_status, new_status, note)
        values (p_ride_id, p_actor_user_id, 'no_driver', 'cancelled', 'customer_cancelled');
        return jsonb_build_object('ride_id', p_ride_id, 'previous_status', 'no_driver', 'status', 'cancelled');
      end if;
    elsif found and v_ride.status in ('accepted','driver_arriving') then
      update public.ride_requests
         set status = 'cancelled', cancelled_at = now(), updated_at = now()
       where id = p_ride_id;

      update public.driver_profiles
         set availability_status = 'available', updated_at = now()
       where user_id = v_ride.driver_user_id;

      insert into public.ride_status_events
        (ride_id, actor_user_id, previous_status, new_status, note)
      values
        (p_ride_id, p_actor_user_id, v_ride.status, 'cancelled', 'customer_cancelled_after_driver_acceptance');

      return jsonb_build_object(
        'ride_id', p_ride_id,
        'previous_status', v_ride.status,
        'status', 'cancelled'
      );
    end if;
  end if;

  return private.transition_ober_ride(
    p_actor_user_id, p_ride_id, p_action, p_vehicle_id
  );
end;
$function$;
