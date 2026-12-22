CREATE OR REPLACE FUNCTION public.create_corporate_manual_package_ride(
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
  p_selected_driver_user_id uuid DEFAULT NULL::uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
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

  -- Quote with Delivery tariff; keep package ride service for existing driver flow.
  update public.fare_quotes q set consumed_at = now()
   where q.id = p_fare_quote_id and q.customer_user_id = p_actor_user_id
     and q.service_code = 'delivery' and q.country_code = v_company.country_code
     and q.consumed_at is null and q.expires_at > now()
   returning q.* into v_quote;
  if not found then raise exception 'Delivery fare quote is invalid, expired, already used, or not owned by this company administrator' using errcode = '22023'; end if;
  if not exists (
    select 1 from public.fare_rate_cards rc
    where rc.id = v_quote.rate_card_id and rc.is_active and rc.effective_from <= now()
      and (rc.effective_until is null or rc.effective_until > now())
      and rc.country_code = v_quote.country_code and rc.city_id is not distinct from v_quote.city_id
      and rc.service_code = 'delivery' and rc.currency_code = v_quote.currency_code
  ) then raise exception 'The market Delivery fare configuration is no longer active' using errcode = '22023'; end if;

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
