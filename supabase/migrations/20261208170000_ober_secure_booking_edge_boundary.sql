-- Move ride booking behind an authenticated Edge Function.
-- Only service_role may execute this SECURITY DEFINER function; the Edge Function
-- validates the caller's JWT and supplies the verified auth user id.
drop function if exists public.create_ride_from_fare_quote(
  uuid, text, numeric, numeric, text, numeric, numeric, smallint
);

create or replace function public.create_ride_from_fare_quote(
  p_customer_user_id uuid,
  p_fare_quote_id uuid,
  p_pickup_label text,
  p_pickup_latitude numeric,
  p_pickup_longitude numeric,
  p_destination_label text,
  p_destination_latitude numeric,
  p_destination_longitude numeric,
  p_passenger_count smallint default 1
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_quote public.fare_quotes%rowtype;
  v_ride_id uuid;
begin
  if p_customer_user_id is null then
    raise exception 'Customer identity is required' using errcode = '28000';
  end if;
  if p_fare_quote_id is null then
    raise exception 'A fare quote is required' using errcode = '22023';
  end if;
  if coalesce(length(trim(p_pickup_label)), 0) = 0
     or coalesce(length(trim(p_destination_label)), 0) = 0
     or length(trim(p_pickup_label)) > 500
     or length(trim(p_destination_label)) > 500 then
    raise exception 'Pickup and destination labels are required' using errcode = '22023';
  end if;
  if p_pickup_latitude is null or p_pickup_latitude not between -90 and 90
     or p_destination_latitude is null or p_destination_latitude not between -90 and 90
     or p_pickup_longitude is null or p_pickup_longitude not between -180 and 180
     or p_destination_longitude is null or p_destination_longitude not between -180 and 180 then
    raise exception 'Coordinates are outside valid geographic bounds' using errcode = '22023';
  end if;
  if p_passenger_count is null or p_passenger_count not between 1 and 8 then
    raise exception 'Passenger count must be between 1 and 8' using errcode = '22023';
  end if;

  update public.fare_quotes q
     set consumed_at = now()
   where q.id = p_fare_quote_id
     and q.customer_user_id = p_customer_user_id
     and q.consumed_at is null
     and q.expires_at > now()
  returning q.* into v_quote;

  if not found then
    raise exception 'Fare quote is invalid, expired, already used, or not owned by this user'
      using errcode = '22023';
  end if;

  if not exists (
    select 1
      from public.fare_rate_cards rc
     where rc.id = v_quote.rate_card_id
       and rc.is_active
       and rc.effective_from <= now()
       and (rc.effective_until is null or rc.effective_until > now())
       and rc.country_code = v_quote.country_code
       and rc.city_id is not distinct from v_quote.city_id
       and rc.service_code = v_quote.service_code
       and rc.currency_code = v_quote.currency_code
  ) then
    raise exception 'The market fare configuration is no longer active'
      using errcode = '22023';
  end if;

  insert into public.ride_requests (
    customer_user_id, country_code, city_id, service_code, status,
    pickup_label, pickup_latitude, pickup_longitude,
    destination_label, destination_latitude, destination_longitude,
    currency_code, currency_exponent, estimated_fare_minor,
    fare_quote_id, passenger_count
  ) values (
    p_customer_user_id, v_quote.country_code, v_quote.city_id, v_quote.service_code, 'requested',
    trim(p_pickup_label), p_pickup_latitude, p_pickup_longitude,
    trim(p_destination_label), p_destination_latitude, p_destination_longitude,
    v_quote.currency_code, v_quote.currency_exponent, v_quote.amount_minor,
    v_quote.id, p_passenger_count
  )
  returning id into v_ride_id;

  insert into public.ride_status_events (
    ride_id, actor_user_id, previous_status, new_status, note
  ) values (
    v_ride_id, p_customer_user_id, null, 'requested', 'Ride request created from a valid fare quote'
  );

  return v_ride_id;
end;
$function$;

revoke all on function public.create_ride_from_fare_quote(
  uuid, uuid, text, numeric, numeric, text, numeric, numeric, smallint
) from public, anon, authenticated;
grant execute on function public.create_ride_from_fare_quote(
  uuid, uuid, text, numeric, numeric, text, numeric, numeric, smallint
) to service_role;
