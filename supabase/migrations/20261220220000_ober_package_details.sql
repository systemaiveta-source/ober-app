alter table public.ride_requests add column if not exists package_details jsonb not null default '{}'::jsonb;
drop function if exists public.create_ride_from_fare_quote(uuid,uuid,text,numeric,numeric,text,numeric,numeric,smallint,text);
create or replace function public.create_ride_from_fare_quote(
 p_customer_user_id uuid,p_fare_quote_id uuid,p_pickup_label text,p_pickup_latitude numeric,p_pickup_longitude numeric,
 p_destination_label text,p_destination_latitude numeric,p_destination_longitude numeric,p_passenger_count smallint,p_payment_method text,p_package_details jsonb
) returns uuid language plpgsql security definer set search_path='' as $function$
declare
 v_quote public.fare_quotes%rowtype; v_ride_id uuid; v_settings public.ober_millas_country_settings%rowtype;
 v_account public.ober_millas_accounts%rowtype; v_balance numeric(20,8); v_required_miles numeric(20,8); v_fare_major numeric; v_package jsonb:=coalesce(p_package_details,'{}'::jsonb);
begin
 if p_customer_user_id is null then raise exception 'Customer identity is required' using errcode='28000'; end if;
 if p_payment_method not in ('cash','bank_transfer','millas') then raise exception 'Unsupported ride payment method' using errcode='22023'; end if;
 if p_fare_quote_id is null then raise exception 'A fare quote is required' using errcode='22023'; end if;
 if coalesce(length(trim(p_pickup_label)),0)=0 or coalesce(length(trim(p_destination_label)),0)=0 or length(trim(p_pickup_label))>500 or length(trim(p_destination_label))>500 then raise exception 'Pickup and destination labels are required' using errcode='22023'; end if;
 if p_pickup_latitude is null or p_pickup_latitude not between -90 and 90 or p_destination_latitude is null or p_destination_latitude not between -90 and 90 or p_pickup_longitude is null or p_pickup_longitude not between -180 and 180 or p_destination_longitude is null or p_destination_longitude not between -180 and 180 then raise exception 'Coordinates are outside valid geographic bounds' using errcode='22023'; end if;
 if p_passenger_count is null or p_passenger_count not between 1 and 8 then raise exception 'Passenger count must be between 1 and 8' using errcode='22023'; end if;
 if jsonb_typeof(v_package)<>'object' then raise exception 'Package details must be an object' using errcode='22023'; end if;
 update public.fare_quotes q set consumed_at=now() where q.id=p_fare_quote_id and q.customer_user_id=p_customer_user_id and q.consumed_at is null and q.expires_at>now() returning q.* into v_quote;
 if not found then raise exception 'Fare quote is invalid, expired, already used, or not owned by this user' using errcode='22023'; end if;
 if not exists(select 1 from public.fare_rate_cards rc where rc.id=v_quote.rate_card_id and rc.is_active and rc.effective_from<=now() and (rc.effective_until is null or rc.effective_until>now()) and rc.country_code=v_quote.country_code and rc.city_id is not distinct from v_quote.city_id and rc.service_code=v_quote.service_code and rc.currency_code=v_quote.currency_code) then raise exception 'The market fare configuration is no longer active' using errcode='22023'; end if;
 if v_quote.service_code='package' then
  if coalesce(length(trim(v_package->>'description')),0)=0 or coalesce(length(trim(v_package->>'recipient_name')),0)=0 or coalesce(length(trim(v_package->>'recipient_phone')),0)=0 then raise exception 'Package description and recipient contact are required' using errcode='22023'; end if;
  if length(v_package->>'description')>1000 or length(coalesce(v_package->>'pickup_instructions',''))>500 or length(coalesce(v_package->>'delivery_instructions',''))>500 or length(v_package->>'recipient_name')>120 or length(v_package->>'recipient_phone')>40 then raise exception 'Package details exceed the allowed length' using errcode='22023'; end if;
 else v_package:='{}'::jsonb; end if;
 if p_payment_method='millas' then
  select * into v_settings from public.ober_millas_country_settings where country_code=v_quote.country_code and is_program_enabled and is_redemption_enabled for share;
  if not found then raise exception 'El pago con millas no está habilitado en este país.' using errcode='22023'; end if;
  if upper(v_settings.currency_code)<>upper(v_quote.currency_code) then raise exception 'La moneda del viaje no coincide con la moneda del programa de millas.' using errcode='22023'; end if;
  insert into public.ober_millas_accounts(passenger_user_id,referral_code) values(p_customer_user_id,'OM-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10))) on conflict(passenger_user_id) do nothing;
  select * into v_account from public.ober_millas_accounts where passenger_user_id=p_customer_user_id for update;
  select coalesce(sum(miles),0) into v_balance from public.ober_millas_ledger where passenger_user_id=p_customer_user_id;
  v_fare_major:=v_quote.amount_minor::numeric/power(10::numeric,v_quote.currency_exponent); v_required_miles:=round(v_fare_major*v_settings.miles_per_currency_value,8);
  if v_required_miles<=0 or v_balance<v_required_miles then raise exception 'No tienes millas suficientes para pagar este viaje.' using errcode='22023'; end if;
 end if;
 insert into public.ride_requests(customer_user_id,country_code,city_id,service_code,status,pickup_label,pickup_latitude,pickup_longitude,destination_label,destination_latitude,destination_longitude,currency_code,currency_exponent,estimated_fare_minor,fare_quote_id,passenger_count,payment_method,vehicle_category,commission_bps_snapshot,minimum_commission_minor_snapshot,package_details)
 values(p_customer_user_id,v_quote.country_code,v_quote.city_id,v_quote.service_code,'requested',trim(p_pickup_label),p_pickup_latitude,p_pickup_longitude,trim(p_destination_label),p_destination_latitude,p_destination_longitude,v_quote.currency_code,v_quote.currency_exponent,v_quote.amount_minor,v_quote.id,p_passenger_count,p_payment_method,v_quote.vehicle_category,v_quote.commission_bps_snapshot,v_quote.minimum_commission_minor_snapshot,v_package) returning id into v_ride_id;
 if p_payment_method='millas' then insert into public.ober_millas_ledger(passenger_user_id,ride_id,entry_type,miles,currency_code,currency_amount_minor,description) values(p_customer_user_id,v_ride_id,'redemption',-v_required_miles,v_quote.currency_code,v_quote.amount_minor,'Reserva de millas para pago de viaje'); end if;
 insert into public.ride_status_events(ride_id,actor_user_id,previous_status,new_status,note) values(v_ride_id,p_customer_user_id,null,'requested','Ride request created from a valid fare quote');
 return v_ride_id;
end; $function$;
revoke all on function public.create_ride_from_fare_quote(uuid,uuid,text,numeric,numeric,text,numeric,numeric,smallint,text,jsonb) from public,anon,authenticated;
grant execute on function public.create_ride_from_fare_quote(uuid,uuid,text,numeric,numeric,text,numeric,numeric,smallint,text,jsonb) to service_role;

notify pgrst, 'reload schema';
