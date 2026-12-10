create or replace function private.ober_offer_next_delivery_driver(p_delivery_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_order public.external_delivery_orders%rowtype;
  v_market public.market_settings%rowtype;
  v_candidate record;
  v_offer_number integer;
  v_offer_id uuid;
  v_offer_expiry timestamptz;
begin
  select * into v_order from public.external_delivery_orders where id=p_delivery_id for update;
  if not found or v_order.status <> 'searching' or v_order.assigned_driver_user_id is not null then
    return jsonb_build_object('offered',false,'reason','delivery_not_dispatchable');
  end if;

  update public.external_delivery_dispatch_offers
     set status='expired',responded_at=now()
   where delivery_order_id=p_delivery_id and status='pending' and expires_at<=now();

  if exists(select 1 from public.external_delivery_dispatch_offers
             where delivery_order_id=p_delivery_id and status='pending' and expires_at>now()) then
    return jsonb_build_object('offered',false,'reason','offer_still_active');
  end if;

  if v_order.created_at + interval '1 minute' <= now() then
    update public.external_delivery_orders set status='no_driver',updated_at=now()
     where id=p_delivery_id and status='searching';
    insert into public.external_delivery_events(delivery_order_id,event_type,details)
    values(p_delivery_id,'no_driver',jsonb_build_object('reason','No driver accepted within one minute.'));
    return jsonb_build_object('offered',false,'reason','no_driver');
  end if;

  select * into v_market from public.market_settings
   where country_code=v_order.country_code and is_enabled=true;
  if not found or not (v_market.enabled_service_codes @> array['delivery']::text[]) then
    update public.external_delivery_orders set status='no_driver',updated_at=now() where id=p_delivery_id;
    insert into public.external_delivery_events(delivery_order_id,event_type,details)
    values(p_delivery_id,'no_driver',jsonb_build_object('reason','Delivery service is disabled in this market.'));
    return jsonb_build_object('offered',false,'reason','delivery_disabled');
  end if;

  select dp.user_id,dv.id as vehicle_id,dv.service_code,
         6371.0088 * 2 * asin(least(1,sqrt(
           power(sin(radians(v_order.pickup_latitude::double precision-dl.latitude::double precision)/2),2) +
           cos(radians(dl.latitude::double precision))*cos(radians(v_order.pickup_latitude::double precision))*
           power(sin(radians(v_order.pickup_longitude::double precision-dl.longitude::double precision)/2),2)
         ))) as distance_km
    into v_candidate
    from public.driver_profiles dp
    join public.driver_live_locations dl on dl.driver_user_id=dp.user_id
    join public.driver_wallets dw on dw.driver_user_id=dp.user_id
    join public.driver_vehicles dv on dv.driver_user_id=dp.user_id
   where dp.country_code=v_order.country_code
     and dp.onboarding_status='approved'
     and dp.availability_status='available'
     and dp.suspended_at is null and dp.archived_at is null
     and dl.recorded_at >= now()-interval '90 seconds'
     and dl.recorded_at <= now()+interval '30 seconds'
     and dw.balance_minor>0
     and dw.currency_code=v_order.currency_code
     and dv.service_code in ('delivery','moto_taxi','taxi')
     and v_market.enabled_service_codes @> array[dv.service_code]::text[]
     and dv.verification_status='approved' and dv.is_active=true
     and (dv.registration_country is null or dv.registration_country=v_order.country_code)
     and not exists(select 1 from public.ride_requests rr where rr.driver_user_id=dp.user_id and rr.status in ('accepted','driver_arriving','in_progress'))
     and not exists(select 1 from public.external_delivery_orders eo where eo.assigned_driver_user_id=dp.user_id and eo.status in ('accepted','at_pickup','picked_up','in_transit'))
     and not exists(select 1 from public.external_delivery_dispatch_offers ao where ao.driver_user_id=dp.user_id and ao.status='pending' and ao.expires_at>now())
     and not exists(select 1 from public.external_delivery_dispatch_offers old where old.delivery_order_id=p_delivery_id and old.driver_user_id=dp.user_id)
     and 6371.0088 * 2 * asin(least(1,sqrt(
           power(sin(radians(v_order.pickup_latitude::double precision-dl.latitude::double precision)/2),2) +
           cos(radians(dl.latitude::double precision))*cos(radians(v_order.pickup_latitude::double precision))*
           power(sin(radians(v_order.pickup_longitude::double precision-dl.longitude::double precision)/2),2)
         ))) <= least(100,greatest(1,coalesce(v_market.driver_dispatch_radius_km,25)))
   order by case dv.service_code when 'delivery' then 0 when 'moto_taxi' then 1 else 2 end,
            distance_km asc, dl.recorded_at desc, dp.created_at asc
   limit 1 for update of dp skip locked;

  if not found then
    return jsonb_build_object('offered',false,'reason','no_eligible_driver_yet');
  end if;

  select coalesce(max(offer_number),0)+1 into v_offer_number
    from public.external_delivery_dispatch_offers where delivery_order_id=p_delivery_id;
  -- A driver has up to one minute to accept; if they decline sooner, the next
  -- eligible driver is offered immediately, still within the order's one-minute window.
  v_offer_expiry:=least(now()+interval '60 seconds',v_order.created_at+interval '1 minute');
  insert into public.external_delivery_dispatch_offers
    (delivery_order_id,driver_user_id,offer_number,status,distance_km,service_code,offered_at,expires_at)
  values
    (p_delivery_id,v_candidate.user_id,v_offer_number,'pending',round(v_candidate.distance_km::numeric,3),v_candidate.service_code,now(),v_offer_expiry)
  returning id into v_offer_id;

  insert into public.external_delivery_events(delivery_order_id,event_type,details)
  values(p_delivery_id,'driver_offered',jsonb_build_object(
    'driver_user_id',v_candidate.user_id,'offer_number',v_offer_number,
    'distance_km',round(v_candidate.distance_km::numeric,3),'service_code',v_candidate.service_code,
    'expires_at',v_offer_expiry
  ));
  return jsonb_build_object('offered',true,'offer_id',v_offer_id,'driver_user_id',v_candidate.user_id,
    'offer_number',v_offer_number,'distance_km',round(v_candidate.distance_km::numeric,3),
    'service_code',v_candidate.service_code,'expires_at',v_offer_expiry);
end;
$function$;