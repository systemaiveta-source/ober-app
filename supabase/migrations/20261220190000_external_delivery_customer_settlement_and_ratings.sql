-- Customer settlement and ratings for WhatsShop-originated Ober deliveries.
-- Additive only: existing ride ratings and delivery records remain intact.

create table if not exists public.external_delivery_ratings (
  id uuid primary key default gen_random_uuid(),
  delivery_order_id uuid not null references public.external_delivery_orders(id) on delete cascade,
  driver_user_id uuid not null references public.driver_profiles(user_id),
  rating smallint not null check (rating between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 500),
  created_at timestamptz not null default now(),
  constraint external_delivery_ratings_delivery_order_id_key unique (delivery_order_id)
);

alter table public.external_delivery_ratings enable row level security;
revoke all on table public.external_delivery_ratings from public, anon, authenticated;
grant select, insert on table public.external_delivery_ratings to service_role;

create or replace function public.ober_refresh_driver_rating(p_driver_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_average numeric(3,2);
  v_count integer;
begin
  if p_driver_user_id is null then
    raise exception 'Driver is required.' using errcode = '22023';
  end if;

  select round(avg(rating)::numeric, 2), count(*)::integer
    into v_average, v_count
  from (
    select rating from public.driver_ratings where driver_user_id = p_driver_user_id
    union all
    select rating from public.external_delivery_ratings where driver_user_id = p_driver_user_id
  ) all_ratings;

  update public.driver_profiles
     set rating = v_average, updated_at = now()
   where user_id = p_driver_user_id;

  return jsonb_build_object('driver_rating', v_average, 'rating_count', coalesce(v_count, 0));
end;
$function$;

revoke all on function public.ober_refresh_driver_rating(uuid) from public, anon, authenticated;
grant execute on function public.ober_refresh_driver_rating(uuid) to service_role;

create or replace function public.ober_report_external_delivery_payment(
  p_delivery_id uuid,
  p_partner_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_order public.external_delivery_orders%rowtype;
begin
  select * into v_order
    from public.external_delivery_orders
   where id = p_delivery_id and partner_id = p_partner_id
   for update;

  if not found then
    raise exception 'Delivery not found for this partner.' using errcode = '42501';
  end if;
  if v_order.status <> 'delivered' or v_order.assigned_driver_user_id is null then
    raise exception 'Payment can only be reported after the delivery is completed.' using errcode = '22023';
  end if;
  if v_order.driver_payment_status = 'confirmed' then
    return jsonb_build_object('success', true, 'driver_payment_status', 'confirmed');
  end if;
  if v_order.driver_payment_status = 'reported_paid' then
    return jsonb_build_object('success', true, 'driver_payment_status', 'reported_paid');
  end if;
  if v_order.driver_payment_status <> 'due' then
    raise exception 'This payment requires support review.' using errcode = '22023';
  end if;

  update public.external_delivery_orders
     set driver_payment_status = 'reported_paid', updated_at = now()
   where id = p_delivery_id;

  insert into public.external_delivery_events(delivery_order_id, event_type, details)
  values (p_delivery_id, 'customer_reported_payment', jsonb_build_object('payment_method', v_order.driver_payment_method));

  return jsonb_build_object('success', true, 'driver_payment_status', 'reported_paid');
end;
$function$;

revoke all on function public.ober_report_external_delivery_payment(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ober_report_external_delivery_payment(uuid, uuid) to service_role;

create or replace function public.ober_confirm_external_delivery_payment(
  p_delivery_id uuid,
  p_driver_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_order public.external_delivery_orders%rowtype;
begin
  select * into v_order
    from public.external_delivery_orders
   where id = p_delivery_id and assigned_driver_user_id = p_driver_user_id
   for update;

  if not found then
    raise exception 'Assigned delivery not found.' using errcode = '42501';
  end if;
  if v_order.status <> 'delivered' then
    raise exception 'Confirm payment only after delivery is completed.' using errcode = '22023';
  end if;
  if v_order.driver_payment_status = 'confirmed' then
    return jsonb_build_object('success', true, 'driver_payment_status', 'confirmed');
  end if;
  if v_order.driver_payment_status <> 'reported_paid' then
    raise exception 'The customer has not reported payment yet.' using errcode = '22023';
  end if;

  update public.external_delivery_orders
     set driver_payment_status = 'confirmed', updated_at = now()
   where id = p_delivery_id;

  insert into public.external_delivery_events(delivery_order_id, actor_driver_user_id, event_type)
  values (p_delivery_id, p_driver_user_id, 'driver_payment_confirmed');

  return jsonb_build_object('success', true, 'driver_payment_status', 'confirmed');
end;
$function$;

revoke all on function public.ober_confirm_external_delivery_payment(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ober_confirm_external_delivery_payment(uuid, uuid) to service_role;

create or replace function public.ober_submit_driver_rating(
  p_ride_id uuid,
  p_rating integer,
  p_comment text default null::text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'auth'
as $function$
declare
  v_ride public.ride_requests%rowtype;
  v_comment text := nullif(trim(coalesce(p_comment, '')), '');
  v_aggregate jsonb;
begin
  if auth.uid() is null then
    raise exception 'Debes iniciar sesión para calificar.' using errcode = '42501';
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'Selecciona una calificación de 1 a 5 estrellas.' using errcode = '22023';
  end if;
  if v_comment is not null and char_length(v_comment) > 500 then
    raise exception 'El comentario no puede superar 500 caracteres.' using errcode = '22023';
  end if;

  select * into v_ride
    from public.ride_requests
   where id = p_ride_id
   for update;

  if not found or v_ride.customer_user_id <> auth.uid() then
    raise exception 'No se encontró un viaje que puedas calificar.' using errcode = '42501';
  end if;
  if v_ride.status <> 'completed' or v_ride.completed_at is null or v_ride.driver_user_id is null then
    raise exception 'Solo puedes calificar un viaje completado con conductor asignado.' using errcode = '22023';
  end if;

  insert into public.driver_ratings (
    ride_id, customer_user_id, driver_user_id, service_code, rating, comment
  ) values (
    v_ride.id, auth.uid(), v_ride.driver_user_id, v_ride.service_code, p_rating, v_comment
  );

  v_aggregate := public.ober_refresh_driver_rating(v_ride.driver_user_id);
  return v_aggregate || jsonb_build_object('success', true, 'rating', p_rating);
exception
  when unique_violation then
    raise exception 'Este viaje ya fue calificado.' using errcode = '23505';
end;
$function$;


-- A delivered order is still an active driver assignment until payment is confirmed.
create or replace function public.ober_accept_external_delivery(p_order_id uuid, p_driver_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  o public.external_delivery_orders%rowtype;
  m public.market_settings%rowtype;
  vid uuid;
  vservice text;
begin
  select * into o from public.external_delivery_orders where id = p_order_id for update;
  if not found or o.status <> 'searching' or o.assigned_driver_user_id is not null then
    raise exception 'Delivery offer is no longer available' using errcode = '40001';
  end if;

  select * into m from public.market_settings where country_code = o.country_code and is_enabled;
  if not found or not (m.enabled_service_codes @> array['delivery']::text[]) then
    raise exception 'Delivery is disabled in this market' using errcode = '42501';
  end if;

  select dv.id, dv.service_code into vid, vservice
  from public.driver_profiles dp
  join public.driver_vehicles dv on dv.driver_user_id = dp.user_id
  join public.driver_live_locations dl on dl.driver_user_id = dp.user_id
  join public.driver_wallets dw on dw.driver_user_id = dp.user_id
  where dp.user_id = p_driver_user_id
    and dp.country_code = o.country_code
    and dp.onboarding_status = 'approved'
    and dp.availability_status = 'available'
    and dp.archived_at is null
    and dv.service_code in ('delivery', 'moto_taxi', 'taxi')
    and dv.verification_status = 'approved'
    and dv.is_active
    and (coalesce(dw.balance_minor, 0) > 0 or coalesce(dw.balance_usdt_micro, 0) > 0)
    and dl.recorded_at >= now() - interval '90 seconds'
    and dl.recorded_at <= now() + interval '30 seconds'
    and (
      dv.service_code = 'delivery'
      or (dv.service_code = 'moto_taxi' and m.enabled_service_codes @> array['moto_taxi']::text[]
        and not public.ober_has_available_delivery_driver_near(o.country_code, o.pickup_latitude::double precision, o.pickup_longitude::double precision))
      or (dv.service_code = 'taxi' and m.enabled_service_codes @> array['taxi']::text[]
        and not public.ober_has_available_delivery_driver_near(o.country_code, o.pickup_latitude::double precision, o.pickup_longitude::double precision))
    )
    and 6371.0088 * 2 * asin(sqrt(
      power(sin(radians(o.pickup_latitude::double precision - dl.latitude) / 2), 2)
      + cos(radians(dl.latitude)) * cos(radians(o.pickup_latitude::double precision))
      * power(sin(radians(o.pickup_longitude::double precision - dl.longitude) / 2), 2)
    )) <= least(100, greatest(1, coalesce(m.driver_dispatch_radius_km, 25)))
    and not exists (
      select 1 from public.ride_requests rr
      where rr.driver_user_id = p_driver_user_id
        and rr.status in ('accepted', 'driver_arriving', 'in_progress')
    )
    and not exists (
      select 1 from public.external_delivery_orders eo
      where eo.assigned_driver_user_id = p_driver_user_id
        and (
          eo.status in ('accepted', 'at_pickup', 'picked_up', 'in_transit')
          or (eo.status = 'delivered' and eo.driver_payment_status <> 'confirmed')
        )
    )
  order by case when dv.service_code = 'delivery' then 0 else 1 end, dv.created_at desc
  limit 1;

  if vid is null then
    raise exception 'Driver is not eligible for delivery at this time' using errcode = '42501';
  end if;

  update public.external_delivery_orders
     set assigned_driver_user_id = p_driver_user_id,
         assigned_vehicle_id = vid,
         status = 'accepted',
         accepted_at = now(),
         updated_at = now()
   where id = p_order_id;

  insert into public.external_delivery_events(delivery_order_id, actor_driver_user_id, event_type)
  values (p_order_id, p_driver_user_id, 'driver_accepted');

  return jsonb_build_object('order_id', p_order_id, 'status', 'accepted', 'vehicle_service_code', vservice);
end;
$function$;
