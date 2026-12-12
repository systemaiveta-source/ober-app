-- Align wallet commission checks with the 100-unit wallet ledger.
-- Nicaragua drivers must retain more than C$50 before new offers are dispatched.
-- Completing an already accepted ride always posts the commission, even if it creates a negative wallet balance.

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
  join public.platform_commissions pc
    on pc.country_code = v_ride.country_code
   and pc.service_code = v_ride.service_code
   and pc.is_active = true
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
$function$
;

CREATE OR REPLACE FUNCTION public.ober_check_driver_wallet_before_accept()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare r public.platform_commissions%rowtype; w public.driver_wallets%rowtype; c public.country_wallet_settings%rowtype; fee numeric; need_usdt bigint; need_local bigint; exp integer;
begin
 if new.status='accepted' and old.status<>'accepted' and new.driver_user_id is not null then
  select * into r from public.platform_commissions where country_code=new.country_code and service_code=new.service_code and is_active;
  if not found then raise exception 'Platform commission is not configured for this market and service'; end if;
  select * into w from public.driver_wallets where driver_user_id=new.driver_user_id for update;
  select * into c from public.country_wallet_settings where country_code=new.country_code and is_enabled;
  if found then
   if c.rate_source='external' and (c.fx_updated_at is null or c.fx_updated_at<now()-interval '48 hours') then raise exception 'Tipo de cambio desactualizado para %. Actualiza la tasa antes de aceptar servicios.',c.local_currency_code; end if;
   if c.usdt_to_local_rate<=0 then raise exception 'Tipo de cambio inválido para la billetera.'; end if;
   fee:=greatest(r.minimum_commission_minor::numeric,coalesce(new.estimated_fare_minor,0)::numeric*r.commission_bps/(power(10::numeric,coalesce(new.currency_exponent,2))*10000));
   need_usdt:=ceil(fee/c.usdt_to_local_rate*1000000)::bigint;
   select coalesce(minor_unit,2) into exp from public.currencies where code=c.local_currency_code;
   need_local:=ceil(fee*100)::bigint;
   if w.driver_user_id is null or not (
      (w.currency_code='USDT' and coalesce(w.balance_usdt_micro,0)>=greatest(need_usdt,case when new.country_code='NI' and c.local_currency_code='NIO' then ceil(50/c.usdt_to_local_rate*1000000)::bigint else 0::bigint end)) or
      (w.currency_code=c.local_currency_code and coalesce(w.balance_minor,0)>=greatest(need_local,case when new.country_code='NI' and c.local_currency_code='NIO' then 5000::bigint else 0::bigint end))
   ) then raise exception 'Saldo insuficiente. Necesitas fondos suficientes para cubrir la comisión y mantener el mínimo de operación.'; end if;
  else
   need_local:=greatest(r.minimum_commission_minor*100,ceil(coalesce(new.estimated_fare_minor,0)::numeric*r.commission_bps*100/(power(10::numeric,coalesce(new.currency_exponent,2))*10000))::bigint);
   if w.driver_user_id is null or w.currency_code<>new.currency_code or w.balance_minor<greatest(need_local,case when new.country_code='NI' and new.currency_code='NIO' then 5000::bigint else 0::bigint end) then raise exception 'Saldo insuficiente: necesitas mantener al menos C$50 para recibir viajes y cubrir la comisión.'; end if;
  end if;
 end if;
 return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.ober_debit_trip_commission()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare r public.platform_commissions%rowtype; w public.driver_wallets%rowtype; c public.country_wallet_settings%rowtype;
 base bigint; fee_local numeric; fee_usdt bigint; fee_local_minor bigint; tx uuid; fee bigint; exp integer;
begin
 if new.status='completed' and old.status<>'completed' and new.driver_user_id is not null then
  if exists(select 1 from public.wallet_transactions where ride_id=new.id and type='commission') then return new; end if;
  select * into r from public.platform_commissions where country_code=new.country_code and service_code=new.service_code and is_active;
  if not found then raise exception 'Platform commission is not configured for this market and service'; end if;
  base:=coalesce(new.final_fare_minor,new.estimated_fare_minor,0);
  if base<0 then raise exception 'Importe del servicio inválido.'; end if;
  select * into w from public.driver_wallets where driver_user_id=new.driver_user_id for update;
  select * into c from public.country_wallet_settings where country_code=new.country_code and is_enabled;
  if found then
   if c.rate_source='external' and (c.fx_updated_at is null or c.fx_updated_at<now()-interval '48 hours') then raise exception 'Tipo de cambio desactualizado para %. No se puede debitar la comisión hasta actualizar la tasa.',c.local_currency_code; end if;
   if c.usdt_to_local_rate<=0 then raise exception 'Tipo de cambio inválido para la billetera.'; end if;
   fee_local:=greatest(r.minimum_commission_minor::numeric,base::numeric*r.commission_bps/(power(10::numeric,coalesce(new.currency_exponent,2))*10000));
   fee_usdt:=ceil(fee_local/c.usdt_to_local_rate*1000000)::bigint;
   select coalesce(minor_unit,2) into exp from public.currencies where code=c.local_currency_code;
   fee_local_minor:=ceil(fee_local*100)::bigint;
   if w.driver_user_id is null then raise exception 'No existe una billetera activa para el conductor.'; end if;
   if w.currency_code='USDT' then
    insert into public.wallet_transactions(driver_user_id,ride_id,type,amount_minor,currency_code,status,description,amount_usdt_micro,local_amount_minor,local_currency_code,fx_rate_usdt_to_local,commission_bps_snapshot,wallet_currency_code,local_commission_amount)
    values(new.driver_user_id,new.id,'commission',fee_usdt,'USDT','posted','Comisión ober · débito en USDT',fee_usdt,fee_local_minor,c.local_currency_code,c.usdt_to_local_rate,r.commission_bps,'USDT',fee_local)
    on conflict(ride_id,type) do nothing returning id into tx;
    if tx is not null then update public.driver_wallets set balance_usdt_micro=balance_usdt_micro-fee_usdt,updated_at=now() where driver_user_id=new.driver_user_id; end if;
   elsif w.currency_code=c.local_currency_code then
    insert into public.wallet_transactions(driver_user_id,ride_id,type,amount_minor,currency_code,status,description,local_amount_minor,local_currency_code,fx_rate_usdt_to_local,commission_bps_snapshot,wallet_currency_code,local_commission_amount)
    values(new.driver_user_id,new.id,'commission',fee_local_minor,c.local_currency_code,'posted','Comisión ober · débito en moneda local',fee_local_minor,c.local_currency_code,c.usdt_to_local_rate,r.commission_bps,c.local_currency_code,fee_local)
    on conflict(ride_id,type) do nothing returning id into tx;
    if tx is not null then update public.driver_wallets set balance_minor=balance_minor-fee_local_minor,updated_at=now() where driver_user_id=new.driver_user_id; end if;
   else
    raise exception 'Saldo insuficiente para cobrar la comisión en USDT o en %.',c.local_currency_code;
   end if;
  else
   fee:=greatest(r.minimum_commission_minor*100,ceil(base::numeric*r.commission_bps*100/(power(10::numeric,coalesce(new.currency_exponent,2))*10000))::bigint);
   if w.driver_user_id is null or w.currency_code<>new.currency_code then raise exception 'Moneda de billetera incompatible con el viaje.'; end if;
   if fee>0 then
    insert into public.wallet_transactions(driver_user_id,ride_id,type,amount_minor,currency_code,status,description)
    values(new.driver_user_id,new.id,'commission',fee,w.currency_code,'posted','Comisión ober por servicio completado ('||(r.commission_bps::numeric/100)::text||'%)')
    on conflict(ride_id,type) do nothing returning id into tx;
    if tx is not null then update public.driver_wallets set balance_minor=balance_minor-fee,updated_at=now() where driver_user_id=new.driver_user_id; end if;
   end if;
  end if;
 end if;
 return new;
end $function$
;
