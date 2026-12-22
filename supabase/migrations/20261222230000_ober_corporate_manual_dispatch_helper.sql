-- Helper for a corporate manual package trip assigned to one selected company driver.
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
