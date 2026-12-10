-- Allow Taxi and Moto Taxi drivers to receive merchant deliveries only as a fallback.
-- Dedicated Delivery drivers remain preferred whenever an eligible driver is nearby.

create or replace function public.ober_has_available_delivery_driver_near(
  p_country_code character(2),
  p_pickup_latitude double precision,
  p_pickup_longitude double precision
) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.driver_profiles dp
      join public.driver_vehicles dv on dv.driver_user_id = dp.user_id
      join public.driver_live_locations dl on dl.driver_user_id = dp.user_id
      join public.driver_wallets dw on dw.driver_user_id = dp.user_id
      join public.market_settings ms on ms.country_code = dp.country_code
     where dp.country_code = p_country_code
       and dp.onboarding_status = 'approved'
       and dp.availability_status = 'available'
       and dp.archived_at is null
       and ms.is_enabled = true
       and ms.enabled_service_codes @> array['delivery']::text[]
       and dv.service_code = 'delivery'
       and dv.verification_status = 'approved'
       and dv.is_active = true
       and dw.balance_minor > 0
       and dl.recorded_at >= now() - interval '90 seconds'
       and dl.recorded_at <= now() + interval '30 seconds'
       and 6371.0088 * 2 * asin(sqrt(
         power(sin(radians(p_pickup_latitude - dl.latitude) / 2), 2) +
         cos(radians(dl.latitude)) * cos(radians(p_pickup_latitude)) *
         power(sin(radians(p_pickup_longitude - dl.longitude) / 2), 2)
       )) <= least(100, greatest(1, coalesce(ms.driver_dispatch_radius_km, 25)))
       and not exists (
         select 1 from public.ride_requests rr
          where rr.driver_user_id = dp.user_id
            and rr.status in ('accepted', 'driver_arriving', 'in_progress')
       )
       and not exists (
         select 1 from public.external_delivery_orders eo
          where eo.assigned_driver_user_id = dp.user_id
            and eo.status in ('accepted', 'at_pickup', 'picked_up', 'in_transit')
       )
  );
$$;

revoke all on function public.ober_has_available_delivery_driver_near(character, double precision, double precision)
  from public, anon, authenticated;
grant execute on function public.ober_has_available_delivery_driver_near(character, double precision, double precision)
  to service_role;

create or replace function public.ober_accept_external_delivery(p_order_id uuid, p_driver_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.external_delivery_orders%rowtype;
  v_market public.market_settings%rowtype;
  v_vehicle_id uuid;
  v_vehicle_service_code text;
begin
  select * into v_order
    from public.external_delivery_orders
   where id = p_order_id
   for update;

  if not found or v_order.status <> 'searching' or v_order.assigned_driver_user_id is not null then
    raise exception 'Delivery offer is no longer available' using errcode = '40001';
  end if;

  select * into v_market
    from public.market_settings
   where country_code = v_order.country_code
     and is_enabled = true;

  if not found or not (v_market.enabled_service_codes @> array['delivery']::text[]) then
    raise exception 'Delivery is disabled in this market' using errcode = '42501';
  end if;

  select dv.id, dv.service_code
    into v_vehicle_id, v_vehicle_service_code
    from public.driver_profiles dp
    join public.driver_vehicles dv on dv.driver_user_id = dp.user_id
    join public.driver_live_locations dl on dl.driver_user_id = dp.user_id
    join public.driver_wallets dw on dw.driver_user_id = dp.user_id
   where dp.user_id = p_driver_user_id
     and dp.country_code = v_order.country_code
     and dp.onboarding_status = 'approved'
     and dp.availability_status = 'available'
     and dp.archived_at is null
     and dv.service_code in ('delivery', 'moto_taxi', 'taxi')
     and dv.verification_status = 'approved'
     and dv.is_active = true
     and dw.balance_minor > 0
     and dl.recorded_at >= now() - interval '90 seconds'
     and dl.recorded_at <= now() + interval '30 seconds'
     and (
       dv.service_code = 'delivery'
       or (
         dv.service_code = 'moto_taxi'
         and v_market.enabled_service_codes @> array['moto_taxi']::text[]
         and not public.ober_has_available_delivery_driver_near(
           v_order.country_code,
           v_order.pickup_latitude::double precision,
           v_order.pickup_longitude::double precision
         )
       )
       or (
         dv.service_code = 'taxi'
         and v_market.enabled_service_codes @> array['taxi']::text[]
         and not public.ober_has_available_delivery_driver_near(
           v_order.country_code,
           v_order.pickup_latitude::double precision,
           v_order.pickup_longitude::double precision
         )
       )
     )
     and 6371.0088 * 2 * asin(sqrt(
       power(sin(radians(v_order.pickup_latitude::double precision - dl.latitude) / 2), 2) +
       cos(radians(dl.latitude)) * cos(radians(v_order.pickup_latitude::double precision)) *
       power(sin(radians(v_order.pickup_longitude::double precision - dl.longitude) / 2), 2)
     )) <= least(100, greatest(1, coalesce(v_market.driver_dispatch_radius_km, 25)))
     and not exists (
       select 1 from public.ride_requests rr
        where rr.driver_user_id = p_driver_user_id
          and rr.status in ('accepted', 'driver_arriving', 'in_progress')
     )
     and not exists (
       select 1 from public.external_delivery_orders eo
        where eo.assigned_driver_user_id = p_driver_user_id
          and eo.status in ('accepted', 'at_pickup', 'picked_up', 'in_transit')
     )
   order by case when dv.service_code = 'delivery' then 0 else 1 end, dv.created_at desc
   limit 1;

  if v_vehicle_id is null then
    raise exception 'Driver is not eligible for delivery at this time' using errcode = '42501';
  end if;

  update public.external_delivery_orders
     set assigned_driver_user_id = p_driver_user_id,
         assigned_vehicle_id = v_vehicle_id,
         status = 'accepted',
         accepted_at = now(),
         updated_at = now()
   where id = p_order_id;

  insert into public.external_delivery_events(delivery_order_id, actor_driver_user_id, event_type)
  values (p_order_id, p_driver_user_id, 'driver_accepted');

  return jsonb_build_object(
    'order_id', p_order_id,
    'status', 'accepted',
    'vehicle_service_code', v_vehicle_service_code
  );
end;
$$;

revoke all on function public.ober_accept_external_delivery(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ober_accept_external_delivery(uuid, uuid) to service_role;
