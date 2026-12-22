-- Corporate admin manual trip: reuse Ober quotes, driver offers and ride lifecycle.
-- Each request is sent only to the single driver selected by the company administrator.

create or replace function private.ober_offer_next_corporate_driver(p_ride_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ride public.ride_requests%rowtype;
  v_company_id uuid;
  v_selected_driver uuid;
  v_candidate record;
  v_offer_number integer;
  v_offer_id uuid;
  v_previous_status text;
begin
  select * into v_ride
  from public.ride_requests
  where id = p_ride_id
  for update;

  if not found or v_ride.driver_user_id is not null
     or v_ride.status not in ('requested','searching') then
    return jsonb_build_object('offered', false, 'reason', 'ride_not_dispatchable');
  end if;

  begin
    v_company_id := (v_ride.package_details->'corporate_dispatch'->>'company_id')::uuid;
    v_selected_driver := nullif(v_ride.package_details->'corporate_dispatch'->>'selected_driver_user_id','')::uuid;
  exception when others then
    raise exception 'Invalid corporate dispatch metadata' using errcode = '22023';
  end;

  if v_company_id is null or v_selected_driver is null or not exists (
    select 1 from public.ober_corporate_companies c
    where c.id = v_company_id and c.status = 'active'
  ) then
    raise exception 'Corporate company and selected driver must be active' using errcode = '42501';
  end if;

  update public.ride_dispatch_offers
     set status = 'expired', responded_at = now()
   where ride_id = p_ride_id
     and dispatch_attempt = v_ride.dispatch_attempt
     and status = 'pending'
     and expires_at <= now();

  if exists (
    select 1 from public.ride_dispatch_offers
    where ride_id = p_ride_id
      and dispatch_attempt = v_ride.dispatch_attempt
      and status = 'pending'
      and expires_at > now()
  ) then
    return jsonb_build_object('offered', false, 'reason', 'offer_still_active');
  end if;

  select coalesce(max(offer_number), 0) + 1
    into v_offer_number
  from public.ride_dispatch_offers
  where ride_id = p_ride_id
    and dispatch_attempt = v_ride.dispatch_attempt;

  select dp.user_id,
         6371.0088 * 2 * asin(least(1, sqrt(
           power(sin(radians(v_ride.pickup_latitude - dl.latitude) / 2), 2) +
           cos(radians(dl.latitude)) * cos(radians(v_ride.pickup_latitude)) *
           power(sin(radians(v_ride.pickup_longitude - dl.longitude) / 2), 2)
         ))) as distance_km
    into v_candidate
  from public.driver_profiles dp
  join public.driver_live_locations dl on dl.driver_user_id = dp.user_id
  join public.driver_wallets dw on dw.driver_user_id = dp.user_id
  join public.platform_commissions pc
    on pc.country_code = v_ride.country_code
   and pc.service_code = v_ride.service_code
   and pc.is_active = true
  join public.ober_corporate_driver_memberships cm
    on cm.driver_user_id = dp.user_id
   and cm.company_id = v_company_id
   and cm.status = 'active'
  join public.ober_corporate_companies cc
    on cc.id = cm.company_id and cc.status = 'active'
  where dp.user_id = v_selected_driver
    and dp.onboarding_status = 'approved'
    and dp.availability_status = 'available'
    and dp.archived_at is null
    and dp.suspended_at is null
    and dp.country_code = v_ride.country_code
    and (dp.city_id is null or v_ride.city_id is null or dp.city_id = v_ride.city_id)
    and dl.recorded_at >= now() - interval '90 seconds'
    and dw.currency_code = v_ride.currency_code
    and dw.balance_minor >= greatest(
      case when v_ride.country_code = 'NI' and v_ride.currency_code = 'NIO' then 5000::bigint else 0::bigint end,
      ceil(greatest(
        coalesce(v_ride.estimated_fare_minor, 0)::numeric * pc.commission_bps / 10000,
        pc.minimum_commission_minor::numeric
      ) * 100)::bigint
    )
    and exists (
      select 1
      from public.driver_vehicles dv
      join public.ober_corporate_company_vehicles cv
        on cv.vehicle_id = dv.id
       and cv.driver_user_id = dp.user_id
       and cv.company_id = v_company_id
       and cv.status = 'active'
      where dv.driver_user_id = dp.user_id
        and dv.service_code = v_ride.service_code
        and dv.verification_status = 'approved'
        and dv.is_active = true
        and (dv.registration_country is null or dv.registration_country = v_ride.country_code)
    )
    and not exists (
      select 1 from public.ride_requests active_ride
      where active_ride.driver_user_id = dp.user_id
        and active_ride.status in ('accepted','driver_arriving','in_progress')
    )
    and not exists (
      select 1 from public.ride_dispatch_offers previous_offer
      where previous_offer.ride_id = p_ride_id
        and previous_offer.dispatch_attempt = v_ride.dispatch_attempt
        and previous_offer.driver_user_id = dp.user_id
    )
    and not exists (
      select 1 from public.ride_dispatch_offers active_offer
      where active_offer.driver_user_id = dp.user_id
        and active_offer.status = 'pending'
        and active_offer.expires_at > now()
    )
  for update of dp skip locked;

  if not found then
    v_previous_status := v_ride.status;
    update public.ride_requests
       set status = 'no_driver', updated_at = now()
     where id = p_ride_id and status <> 'no_driver';
    if v_previous_status <> 'no_driver' then
      insert into public.ride_status_events
        (ride_id, actor_user_id, previous_status, new_status, note)
      values
        (p_ride_id, null, v_previous_status, 'no_driver',
         'The selected company driver is not eligible or available for this manual trip.');
    end if;
    return jsonb_build_object('offered', false, 'reason', 'selected_driver_unavailable');
  end if;

  insert into public.ride_dispatch_offers
    (ride_id, driver_user_id, offer_number, dispatch_attempt, status, distance_km, offered_at, expires_at)
  values
    (p_ride_id, v_candidate.user_id, v_offer_number, v_ride.dispatch_attempt, 'pending',
     round(v_candidate.distance_km::numeric, 3), now(), now() + interval '30 seconds')
  returning id into v_offer_id;

  v_previous_status := v_ride.status;
  update public.ride_requests
     set status = 'searching', updated_at = now()
   where id = p_ride_id and status <> 'searching';

  insert into public.ride_status_events
    (ride_id, actor_user_id, previous_status, new_status, note)
  values
    (p_ride_id, null, v_previous_status, 'searching',
     'Corporate manual trip offer sent only to the selected company driver.');

  return jsonb_build_object(
    'offered', true,
    'offer_id', v_offer_id,
    'driver_user_id', v_candidate.user_id,
    'offer_number', v_offer_number,
    'dispatch_attempt', v_ride.dispatch_attempt,
    'distance_km', round(v_candidate.distance_km::numeric, 3),
    'expires_at', now() + interval '30 seconds'
  );
end;
$function$;

revoke all on function private.ober_offer_next_corporate_driver(uuid) from public, anon, authenticated;

create or replace function private.ober_offer_next_driver(p_ride_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ride public.ride_requests%rowtype;
  v_radius numeric(6,2);
  v_candidate record;
  v_offer_number integer;
  v_offer_id uuid;
  v_previous_status text;
begin
  -- Corporate manual package requests are dispatched only inside their owning fleet.
  if exists (
    select 1 from public.ride_requests r
    where r.id = p_ride_id
      and r.service_code = 'package'
      and r.package_details ? 'corporate_dispatch'
  ) then
    return private.ober_offer_next_corporate_driver(p_ride_id);
  end if;

  select * into v_ride
  from public.ride_requests
  where id = p_ride_id
  for update;

  if not found or v_ride.driver_user_id is not null
     or v_ride.status not in ('requested','searching') then
    return jsonb_build_object('offered', false, 'reason', 'ride_not_dispatchable');
  end if;

  update public.ride_dispatch_offers
     set status = 'expired', responded_at = now()
   where ride_id = p_ride_id
     and status = 'pending'
     and expires_at <= now();

  if exists (
    select 1 from public.ride_dispatch_offers
    where ride_id = p_ride_id and status = 'pending' and expires_at > now()
  ) then
    return jsonb_build_object('offered', false, 'reason', 'offer_still_active');
  end if;

  select coalesce(ms.driver_dispatch_radius_km, 25)
    into v_radius
  from public.market_settings ms
  where ms.country_code = v_ride.country_code and ms.is_enabled = true;
  v_radius := least(100, greatest(1, coalesce(v_radius, 25)));

  select dp.user_id,
         6371.0088 * 2 * asin(least(1, sqrt(
           power(sin(radians(v_ride.pickup_latitude - dl.latitude) / 2), 2) +
           cos(radians(dl.latitude)) * cos(radians(v_ride.pickup_latitude)) *
           power(sin(radians(v_ride.pickup_longitude - dl.longitude) / 2), 2)
         ))) as distance_km
    into v_candidate
  from public.driver_profiles dp
  join public.driver_live_locations dl on dl.driver_user_id = dp.user_id
  join public.driver_wallets dw on dw.driver_user_id = dp.user_id
  join public.platform_commissions pc
    on pc.country_code = v_ride.country_code
   and pc.service_code = v_ride.service_code
   and pc.is_active = true
  where dp.onboarding_status = 'approved'
    and dp.availability_status = 'available'
    and dp.archived_at is null
    and dp.country_code = v_ride.country_code
    and (dp.city_id is null or v_ride.city_id is null or dp.city_id = v_ride.city_id)
    and dl.recorded_at >= now() - interval '90 seconds'
    and dw.currency_code = v_ride.currency_code
    and dw.balance_minor >= greatest(
      ceil((coalesce(v_ride.estimated_fare_minor, 0)::numeric * pc.commission_bps) / 10000)::bigint,
      pc.minimum_commission_minor
    )
    and exists (
      select 1 from public.driver_vehicles dv
      where dv.driver_user_id = dp.user_id
        and dv.service_code = v_ride.service_code
        and dv.verification_status = 'approved'
        and dv.is_active = true
        and (dv.registration_country is null or dv.registration_country = v_ride.country_code)
    )
    and not exists (
      select 1 from public.ride_requests active_ride
      where active_ride.driver_user_id = dp.user_id
        and active_ride.status in ('accepted','driver_arriving','in_progress')
    )
    and not exists (
      select 1 from public.ride_dispatch_offers previous_offer
      where previous_offer.ride_id = p_ride_id
        and previous_offer.driver_user_id = dp.user_id
    )
    and 6371.0088 * 2 * asin(least(1, sqrt(
      power(sin(radians(v_ride.pickup_latitude - dl.latitude) / 2), 2) +
      cos(radians(dl.latitude)) * cos(radians(v_ride.pickup_latitude)) *
      power(sin(radians(v_ride.pickup_longitude - dl.longitude) / 2), 2)
    ))) <= v_radius
  order by distance_km asc, dl.recorded_at desc, dp.created_at asc
  limit 1
  for update of dp skip locked;

  if not found then
    v_previous_status := v_ride.status;
    update public.ride_requests
       set status = 'no_driver', updated_at = now()
     where id = p_ride_id and status <> 'no_driver';
    if v_previous_status <> 'no_driver' then
      insert into public.ride_status_events
        (ride_id, actor_user_id, previous_status, new_status, note)
      values
        (p_ride_id, null, v_previous_status, 'no_driver',
         'No eligible nearby driver was available for the sequential dispatch offer.');
    end if;
    return jsonb_build_object('offered', false, 'reason', 'no_driver');
  end if;

  select coalesce(max(offer_number), 0) + 1
    into v_offer_number
  from public.ride_dispatch_offers
  where ride_id = p_ride_id;

  insert into public.ride_dispatch_offers
    (ride_id, driver_user_id, offer_number, status, distance_km, offered_at, expires_at)
  values
    (p_ride_id, v_candidate.user_id, v_offer_number, 'pending',
     round(v_candidate.distance_km::numeric, 3), now(), now() + interval '30 seconds')
  returning id into v_offer_id;

  v_previous_status := v_ride.status;
  update public.ride_requests
     set status = 'searching', updated_at = now()
   where id = p_ride_id and status <> 'searching';

  insert into public.ride_status_events
    (ride_id, actor_user_id, previous_status, new_status, note)
  values
    (p_ride_id, null, v_previous_status, 'searching',
     'Sequential offer #' || v_offer_number || ' sent to the closest eligible driver.');

  return jsonb_build_object(
    'offered', true,
    'offer_id', v_offer_id,
    'driver_user_id', v_candidate.user_id,
    'offer_number', v_offer_number,
    'distance_km', round(v_candidate.distance_km::numeric, 3),
    'expires_at', now() + interval '30 seconds'
  );
end;
$function$;

revoke all on function private.ober_offer_next_driver(uuid) from public, anon, authenticated;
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
    -- Use the same ride-first lock order as acceptance for broadcast offers.
    select * into v_ride from public.ride_requests where id = p_ride_id for update;
    if not found then raise exception 'Ride not found' using errcode = 'P0002'; end if;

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

    if exists (select 1 from public.ride_requests r where r.id = p_ride_id and r.package_details ? 'corporate_dispatch') then
      perform private.ober_offer_next_corporate_driver(p_ride_id);
    else
      perform private.ober_offer_next_driver(p_ride_id);
    end if;
    return jsonb_build_object(
      'ride_id', p_ride_id,
      'status', 'declined',
      'next_driver_search_started', true
    );
  end if;

  if p_action = 'accept' then
    -- Lock the ride before locking an individual offer. Broadcast offers may
    -- be accepted simultaneously; this lock order prevents cross-offer deadlocks.
    select * into v_ride
    from public.ride_requests
    where id = p_ride_id
    for update;
    if not found then raise exception 'Ride not found' using errcode = 'P0002'; end if;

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

    if found and v_ride.status = 'no_driver' then
      update public.ride_requests
         set status = 'cancelled', cancelled_at = now(), updated_at = now()
       where id = p_ride_id;
      insert into public.ride_status_events
        (ride_id, actor_user_id, previous_status, new_status, note)
      values (p_ride_id, p_actor_user_id, 'no_driver', 'cancelled', 'customer_cancelled');
      return jsonb_build_object('ride_id', p_ride_id, 'previous_status', 'no_driver', 'status', 'cancelled');
    end if;
  end if;

  return private.transition_ober_ride(
    p_actor_user_id, p_ride_id, p_action, p_vehicle_id
  );
end;
$function$;

revoke all on function private.respond_ober_ride_offer(uuid,uuid,text,uuid) from public, anon, authenticated;
create or replace function public.create_corporate_manual_package_ride(
  p_actor_user_id uuid,
  p_company_id uuid,
  p_fare_quote_id uuid,
  p_pickup_label text,
  p_pickup_latitude numeric,
  p_pickup_longitude numeric,
  p_destination_label text,
  p_destination_latitude numeric,
  p_destination_longitude numeric,
  p_package_details jsonb,
  p_dispatch_mode text,
  p_selected_driver_user_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_company public.ober_corporate_companies%rowtype;
  v_quote public.fare_quotes%rowtype;
  v_package jsonb := coalesce(p_package_details, '{}'::jsonb);
  v_dispatch jsonb;
  v_ride_id uuid;
begin
  if p_actor_user_id is null or p_company_id is null then
    raise exception 'Corporate administrator identity is required' using errcode = '28000';
  end if;
  select * into v_company from public.ober_corporate_companies
  where id = p_company_id and admin_user_id = p_actor_user_id and status = 'active'
  for share;
  if not found then raise exception 'Corporate company access denied' using errcode = '42501'; end if;
  if p_dispatch_mode <> 'driver' or p_selected_driver_user_id is null then
    raise exception 'Select exactly one company driver for this manual trip' using errcode = '22023';
  end if;
  if p_dispatch_mode = 'driver' and not exists (
    select 1 from public.ober_corporate_driver_memberships m
    join public.ober_corporate_company_vehicles cv
      on cv.company_id = m.company_id and cv.driver_user_id = m.driver_user_id and cv.status = 'active'
    join public.driver_vehicles dv
      on dv.id = cv.vehicle_id and dv.driver_user_id = m.driver_user_id
     and dv.service_code = 'package' and dv.is_active and dv.verification_status = 'approved'
    where m.company_id = p_company_id and m.driver_user_id = p_selected_driver_user_id and m.status = 'active'
  ) then
    raise exception 'Selected driver is not an eligible member of this company fleet' using errcode = '42501';
  end if;

  if p_fare_quote_id is null then raise exception 'A fare quote is required' using errcode = '22023'; end if;
  if coalesce(length(trim(p_pickup_label)),0)=0 or coalesce(length(trim(p_destination_label)),0)=0
     or length(trim(p_pickup_label))>500 or length(trim(p_destination_label))>500 then
    raise exception 'Pickup and destination labels are required' using errcode = '22023';
  end if;
  if p_pickup_latitude is null or p_pickup_latitude not between -90 and 90
     or p_destination_latitude is null or p_destination_latitude not between -90 and 90
     or p_pickup_longitude is null or p_pickup_longitude not between -180 and 180
     or p_destination_longitude is null or p_destination_longitude not between -180 and 180 then
    raise exception 'Coordinates are outside valid geographic bounds' using errcode = '22023';
  end if;
  if jsonb_typeof(v_package) <> 'object'
     or coalesce(length(trim(v_package->>'description')),0)=0
     or coalesce(length(trim(v_package->>'recipient_name')),0)=0
     or coalesce(length(trim(v_package->>'recipient_phone')),0)=0
     or coalesce(length(trim(v_package->>'caller_name')),0)=0
     or coalesce(length(trim(v_package->>'caller_phone')),0)=0 then
    raise exception 'Package and both contact details are required' using errcode = '22023';
  end if;
  if length(v_package->>'description')>1000
     or length(coalesce(v_package->>'pickup_instructions',''))>500
     or length(coalesce(v_package->>'delivery_instructions',''))>500
     or length(v_package->>'recipient_name')>120
     or length(v_package->>'recipient_phone')>40
     or length(v_package->>'caller_name')>120
     or length(v_package->>'caller_phone')>40 then
    raise exception 'Package or contact details exceed the allowed length' using errcode = '22023';
  end if;

  update public.fare_quotes q set consumed_at = now()
   where q.id = p_fare_quote_id and q.customer_user_id = p_actor_user_id
     and q.service_code = 'package' and q.country_code = v_company.country_code
     and q.consumed_at is null and q.expires_at > now()
   returning q.* into v_quote;
  if not found then raise exception 'Fare quote is invalid, expired, already used, or not owned by this company administrator' using errcode = '22023'; end if;
  if not exists (
    select 1 from public.fare_rate_cards rc
    where rc.id = v_quote.rate_card_id and rc.is_active and rc.effective_from <= now()
      and (rc.effective_until is null or rc.effective_until > now())
      and rc.country_code = v_quote.country_code and rc.city_id is not distinct from v_quote.city_id
      and rc.service_code = v_quote.service_code and rc.currency_code = v_quote.currency_code
  ) then raise exception 'The market fare configuration is no longer active' using errcode = '22023'; end if;

  v_dispatch := jsonb_build_object(
    'company_id', p_company_id,
    'created_by', p_actor_user_id,
    'dispatch_mode', p_dispatch_mode,
    'selected_driver_user_id', p_selected_driver_user_id
  );
  v_package := v_package || jsonb_build_object('corporate_dispatch', v_dispatch);

  insert into public.ride_requests (
    customer_user_id,country_code,city_id,service_code,status,
    pickup_label,pickup_latitude,pickup_longitude,
    destination_label,destination_latitude,destination_longitude,
    currency_code,currency_exponent,estimated_fare_minor,fare_quote_id,
    passenger_count,payment_method,vehicle_category,commission_bps_snapshot,
    minimum_commission_minor_snapshot,package_details
  ) values (
    p_actor_user_id,v_quote.country_code,v_quote.city_id,'package','requested',
    trim(p_pickup_label),p_pickup_latitude,p_pickup_longitude,
    trim(p_destination_label),p_destination_latitude,p_destination_longitude,
    v_quote.currency_code,v_quote.currency_exponent,v_quote.amount_minor,v_quote.id,
    1,'cash',null,v_quote.commission_bps_snapshot,
    v_quote.minimum_commission_minor_snapshot,v_package
  ) returning id into v_ride_id;

  return v_ride_id;
end;
$function$;

revoke all on function public.create_corporate_manual_package_ride(uuid,uuid,uuid,text,numeric,numeric,text,numeric,numeric,jsonb,text,uuid) from public,anon,authenticated;
grant execute on function public.create_corporate_manual_package_ride(uuid,uuid,uuid,text,numeric,numeric,text,numeric,numeric,jsonb,text,uuid) to service_role;

create or replace function private.ober_dispatch_new_ride()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.fare_quote_id is not null and new.status = 'requested' then
    if new.package_details ? 'corporate_dispatch' then
      insert into public.ride_status_events
        (ride_id, actor_user_id, previous_status, new_status, note)
      values
        (new.id, (new.package_details->'corporate_dispatch'->>'created_by')::uuid,
         null, 'requested', 'Corporate administrator created a manual trip for a third-party caller.');
    end if;
    perform private.ober_offer_next_driver(new.id);
  end if;
  return new;
end;
$function$;

revoke all on function private.ober_dispatch_new_ride() from public, anon, authenticated;

notify pgrst, 'reload schema';
