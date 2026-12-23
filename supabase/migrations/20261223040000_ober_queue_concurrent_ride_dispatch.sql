-- Keep public ride requests queued when concurrent dispatch temporarily locks the only eligible driver.
-- Reuse the existing 10-second cron job; corporate manual dispatch remains isolated.
CREATE OR REPLACE FUNCTION private.ober_offer_next_driver(p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ride public.ride_requests%rowtype;
  v_radius numeric(6,2);
  v_candidate record;
  v_offer_number integer;
  v_offer_id uuid;
  v_previous_status text;
begin
  -- Only corporate manual package requests bypass public nearest-driver dispatch.
  if exists (
    select 1 from public.ride_requests r
    where r.id = p_ride_id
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
  join lateral (
    select coalesce(tcc.commission_bps, pc.commission_bps) as commission_bps,
           coalesce(tcc.minimum_commission_minor, pc.minimum_commission_minor) as minimum_commission_minor
      from public.platform_commissions pc
      left join public.taxi_category_commissions tcc
        on v_ride.service_code = 'taxi'
       and tcc.country_code = v_ride.country_code
       and tcc.vehicle_category = coalesce(v_ride.vehicle_category, 'economico')
       and tcc.is_active = true
     where pc.country_code = v_ride.country_code
       and pc.service_code = v_ride.service_code
       and pc.is_active = true
  ) pc on true
  where dp.onboarding_status = 'approved'
    and dp.availability_status = 'available'
    and dp.archived_at is null
    and dp.suspended_at is null
    and dp.country_code = v_ride.country_code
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
      select 1 from public.driver_vehicles dv
      where dv.driver_user_id = dp.user_id
        and dv.service_code = v_ride.service_code
        and (v_ride.service_code <> 'taxi' or public.ober_taxi_vehicle_can_serve_category(dv.vehicle_category, v_ride.vehicle_category))
        and dv.verification_status = 'approved'
        and dv.is_active = true
        and (dv.registration_country is null or dv.registration_country = v_ride.country_code)
    )
    and (
      v_ride.payment_method <> 'bank_transfer'
      or exists (
        select 1
        from public.driver_payment_methods dpm
        where dpm.driver_user_id = dp.user_id
          and dpm.is_active = true
          and dpm.payment_type in ('bank', 'mobile_wallet')
      )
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
    if v_previous_status <> 'searching' then
      update public.ride_requests
         set status = 'searching', updated_at = now()
       where id = p_ride_id and status = 'requested';
      insert into public.ride_status_events
        (ride_id, actor_user_id, previous_status, new_status, note)
      values
        (p_ride_id, null, v_previous_status, 'searching',
         'No eligible driver at this instant; ride remains queued for automatic dispatch retry.');
    end if;
    return jsonb_build_object('offered', false, 'reason', 'queued_waiting_for_driver');
  end if;

  select coalesce(max(offer_number), 0) + 1
    into v_offer_number
  from public.ride_dispatch_offers
  where ride_id = p_ride_id;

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
     'Sequential offer #' || v_offer_number || ' sent to the closest eligible driver.');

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

CREATE OR REPLACE FUNCTION public.ober_dispatch_expired_ride_offers()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ride_id uuid;
  v_processed integer := 0;
begin
  -- Retry public rides that are waiting without a live offer. Corporate
  -- manual dispatch is intentionally excluded and keeps its own dispatcher.
  for v_ride_id in
    select r.id
    from public.ride_requests r
    where r.status in ('requested','searching')
      and r.driver_user_id is null
      and not coalesce(r.package_details ? 'corporate_dispatch', false)
      and not exists (
        select 1
        from public.ride_dispatch_offers o
        where o.ride_id = r.id
          and o.dispatch_attempt = r.dispatch_attempt
          and o.status = 'pending'
          and o.expires_at > now()
      )
    order by r.created_at asc
    limit 100
    for update of r skip locked
  loop
    perform private.ober_offer_next_driver(v_ride_id);
    v_processed := v_processed + 1;
  end loop;
  return jsonb_build_object('processed', v_processed);
end;
$function$;
