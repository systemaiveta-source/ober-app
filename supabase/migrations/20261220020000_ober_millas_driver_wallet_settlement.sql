-- Atomic Ober Millas redemption: reserve passenger miles at booking,
-- release them on cancellation, and credit the driver's local wallet before
-- the existing commission debit runs on trip completion.

alter table public.ride_requests drop constraint if exists ride_requests_payment_method_check;
alter table public.ride_requests add constraint ride_requests_payment_method_check
  check (payment_method = any (array['cash','bank_transfer','millas']));

alter table public.wallet_transactions drop constraint if exists wallet_transactions_type_check;
alter table public.wallet_transactions add constraint wallet_transactions_type_check
  check (type = any (array['topup','commission','adjustment','refund','promotion','referral_bonus','miles_payment']));

create unique index if not exists ober_millas_one_redemption_per_ride
  on public.ober_millas_ledger(ride_id) where ride_id is not null and entry_type='redemption';
create unique index if not exists ober_millas_one_release_per_ride
  on public.ober_millas_ledger(ride_id) where ride_id is not null and entry_type='redemption_release';

create or replace function public.create_ride_from_fare_quote(
  p_customer_user_id uuid,
  p_fare_quote_id uuid,
  p_pickup_label text,
  p_pickup_latitude numeric,
  p_pickup_longitude numeric,
  p_destination_label text,
  p_destination_latitude numeric,
  p_destination_longitude numeric,
  p_passenger_count smallint,
  p_payment_method text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quote public.fare_quotes%rowtype;
  v_ride_id uuid;
  v_settings public.ober_millas_country_settings%rowtype;
  v_account public.ober_millas_accounts%rowtype;
  v_balance numeric(20,8);
  v_required_miles numeric(20,8);
  v_fare_major numeric;
begin
  if p_customer_user_id is null then
    raise exception 'Customer identity is required' using errcode='28000';
  end if;
  if p_payment_method not in ('cash','bank_transfer','millas') then
    raise exception 'Unsupported ride payment method' using errcode='22023';
  end if;
  if p_fare_quote_id is null then raise exception 'A fare quote is required' using errcode='22023'; end if;
  if coalesce(length(trim(p_pickup_label)),0)=0 or coalesce(length(trim(p_destination_label)),0)=0
     or length(trim(p_pickup_label))>500 or length(trim(p_destination_label))>500 then
    raise exception 'Pickup and destination labels are required' using errcode='22023';
  end if;
  if p_pickup_latitude is null or p_pickup_latitude not between -90 and 90
     or p_destination_latitude is null or p_destination_latitude not between -90 and 90
     or p_pickup_longitude is null or p_pickup_longitude not between -180 and 180
     or p_destination_longitude is null or p_destination_longitude not between -180 and 180 then
    raise exception 'Coordinates are outside valid geographic bounds' using errcode='22023';
  end if;
  if p_passenger_count is null or p_passenger_count not between 1 and 8 then
    raise exception 'Passenger count must be between 1 and 8' using errcode='22023';
  end if;

  update public.fare_quotes q set consumed_at=now()
   where q.id=p_fare_quote_id and q.customer_user_id=p_customer_user_id
     and q.consumed_at is null and q.expires_at>now()
   returning q.* into v_quote;
  if not found then
    raise exception 'Fare quote is invalid, expired, already used, or not owned by this user' using errcode='22023';
  end if;
  if not exists (
    select 1 from public.fare_rate_cards rc
     where rc.id=v_quote.rate_card_id and rc.is_active and rc.effective_from<=now()
       and (rc.effective_until is null or rc.effective_until>now())
       and rc.country_code=v_quote.country_code
       and rc.city_id is not distinct from v_quote.city_id
       and rc.service_code=v_quote.service_code and rc.currency_code=v_quote.currency_code
  ) then raise exception 'The market fare configuration is no longer active' using errcode='22023'; end if;

  if p_payment_method='millas' then
    select * into v_settings from public.ober_millas_country_settings
     where country_code=v_quote.country_code and is_program_enabled and is_redemption_enabled
     for share;
    if not found then raise exception 'El pago con millas no está habilitado en este país.' using errcode='22023'; end if;
    if upper(v_settings.currency_code)<>upper(v_quote.currency_code) then
      raise exception 'La moneda del viaje no coincide con la moneda del programa de millas.' using errcode='22023';
    end if;
    insert into public.ober_millas_accounts(passenger_user_id,referral_code)
    values(p_customer_user_id,'OM-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)))
    on conflict(passenger_user_id) do nothing;
    select * into v_account from public.ober_millas_accounts
     where passenger_user_id=p_customer_user_id for update;
    select coalesce(sum(miles),0) into v_balance
      from public.ober_millas_ledger where passenger_user_id=p_customer_user_id;
    v_fare_major := v_quote.amount_minor::numeric / power(10::numeric,v_quote.currency_exponent);
    v_required_miles := round(v_fare_major*v_settings.miles_per_currency_value,8);
    if v_required_miles<=0 or v_balance<v_required_miles then
      raise exception 'No tienes millas suficientes para pagar este viaje.' using errcode='22023';
    end if;
  end if;

  insert into public.ride_requests (
    customer_user_id,country_code,city_id,service_code,status,
    pickup_label,pickup_latitude,pickup_longitude,
    destination_label,destination_latitude,destination_longitude,
    currency_code,currency_exponent,estimated_fare_minor,
    fare_quote_id,passenger_count,payment_method,vehicle_category,
    commission_bps_snapshot,minimum_commission_minor_snapshot
  ) values (
    p_customer_user_id,v_quote.country_code,v_quote.city_id,v_quote.service_code,'requested',
    trim(p_pickup_label),p_pickup_latitude,p_pickup_longitude,
    trim(p_destination_label),p_destination_latitude,p_destination_longitude,
    v_quote.currency_code,v_quote.currency_exponent,v_quote.amount_minor,
    v_quote.id,p_passenger_count,p_payment_method,v_quote.vehicle_category,
    v_quote.commission_bps_snapshot,v_quote.minimum_commission_minor_snapshot
  ) returning id into v_ride_id;

  if p_payment_method='millas' then
    insert into public.ober_millas_ledger(
      passenger_user_id,ride_id,entry_type,miles,currency_code,currency_amount_minor,description
    ) values (
      p_customer_user_id,v_ride_id,'redemption',-v_required_miles,v_quote.currency_code,
      v_quote.amount_minor,'Reserva de millas para pago de viaje'
    );
  end if;

  insert into public.ride_status_events(ride_id,actor_user_id,previous_status,new_status,note)
  values(v_ride_id,p_customer_user_id,null,'requested','Ride request created from a valid fare quote');
  return v_ride_id;
end;
$$;

create or replace function private.ober_release_reserved_millas_on_cancel()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_redemption public.ober_millas_ledger%rowtype;
begin
  if new.status='cancelled' and old.status<>'cancelled' and old.payment_method='millas' then
    select * into v_redemption from public.ober_millas_ledger
     where ride_id=new.id and entry_type='redemption' and passenger_user_id=new.customer_user_id
     for update;
    if found then
      insert into public.ober_millas_ledger(
        passenger_user_id,ride_id,entry_type,miles,currency_code,currency_amount_minor,description
      ) values (
        old.customer_user_id,old.id,'redemption_release',abs(v_redemption.miles),
        v_redemption.currency_code,v_redemption.currency_amount_minor,
        'Devolución automática de millas por cancelación del viaje'
      ) on conflict do nothing;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists ober_release_reserved_millas_after_cancel on public.ride_requests;
create trigger ober_release_reserved_millas_after_cancel
  after update of status on public.ride_requests
  for each row execute function private.ober_release_reserved_millas_on_cancel();

create or replace function private.ober_credit_millas_to_driver_wallet()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_redemption public.ober_millas_ledger%rowtype;
  v_settings public.ober_millas_country_settings%rowtype;
  v_wallet public.driver_wallets%rowtype;
  v_credit_minor bigint;
  v_inserted integer := 0;
begin
  if new.status='completed' and old.status<>'completed' and new.payment_method='millas' then
    select * into v_redemption from public.ober_millas_ledger
     where ride_id=new.id and entry_type='redemption'
       and passenger_user_id=new.customer_user_id for update;
    if not found then raise exception 'No existe una reserva válida de millas para este viaje.'; end if;
    if exists(select 1 from public.wallet_transactions where ride_id=new.id and type='miles_payment') then
      return new;
    end if;
    select * into v_settings from public.ober_millas_country_settings
     where country_code=new.country_code and is_program_enabled and is_redemption_enabled;
    if not found or upper(v_settings.currency_code)<>upper(new.currency_code) then
      raise exception 'La configuración de conversión de millas no está disponible.';
    end if;
    if new.driver_user_id is null then raise exception 'No hay conductor asignado para acreditar el pago con millas.'; end if;
    select * into v_wallet from public.driver_wallets
     where driver_user_id=new.driver_user_id for update;
    if not found or upper(v_wallet.currency_code)<>upper(new.currency_code) then
      raise exception 'La billetera local del conductor no coincide con la moneda del viaje.';
    end if;
    v_credit_minor := round(coalesce(new.final_fare_minor,new.estimated_fare_minor,0)::numeric
      * 100 / power(10::numeric,new.currency_exponent))::bigint;
    if v_credit_minor<=0 then raise exception 'El importe del pago con millas no es válido.'; end if;

    insert into public.wallet_transactions(
      driver_user_id,ride_id,type,amount_minor,currency_code,status,description,
      local_amount_minor,local_currency_code,wallet_currency_code
    ) values (
      new.driver_user_id,new.id,'miles_payment',v_credit_minor,new.currency_code,'posted',
      'Pago del pasajero con Ober Millas · acreditado automáticamente',
      v_credit_minor,new.currency_code,new.currency_code
    ) on conflict(ride_id,type) do nothing;
    get diagnostics v_inserted = row_count;

    if v_inserted > 0 then
      update public.driver_wallets
         set balance_minor=balance_minor+v_credit_minor,updated_at=now()
       where driver_user_id=new.driver_user_id;
    end if;
  end if;
  return new;
end;
$$;

-- This BEFORE trigger name sorts before ober_debit_trip_commission, so the
-- fare credit is present when the existing commission trigger debits its fee.
drop trigger if exists ober_a_credit_millas_to_driver_wallet on public.ride_requests;
create trigger ober_a_credit_millas_to_driver_wallet
  before update of status on public.ride_requests
  for each row execute function private.ober_credit_millas_to_driver_wallet();

create or replace function private.enforce_ober_ride_payment_completion()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
begin
  if old.status<>'completed' and new.status='completed' then
    if new.payment_method='cash' then
      new.payment_status:='paid';
      new.payment_received_at:=coalesce(new.payment_received_at,now());
    elsif new.payment_method='millas' then
      if not exists(select 1 from public.ober_millas_ledger
        where ride_id=new.id and passenger_user_id=new.customer_user_id and entry_type='redemption') then
        raise exception 'El pago con millas no tiene una reserva válida.' using errcode='42501';
      end if;
      new.payment_status:='paid';
      new.payment_received_at:=coalesce(new.payment_received_at,now());
    elsif new.payment_method='bank_transfer' and new.payment_status<>'paid' then
      raise exception 'A bank transfer must be reviewed and approved before completing this ride'
        using errcode='42501';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.ober_millas_admin_update_country(
  p_country_code char(2),
  p_currency_code text,
  p_program_enabled boolean,
  p_earning_enabled boolean,
  p_referrals_enabled boolean,
  p_redemption_enabled boolean,
  p_units_per_currency numeric,
  p_miles_per_currency_value numeric,
  p_referral_reward_percent numeric
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_user uuid:=auth.uid();
begin
  if v_user is null or not exists(
    select 1 from public.user_roles where user_id=v_user and role='super_admin'
  ) then raise exception 'Superadministrator access required' using errcode='42501'; end if;
  if p_units_per_currency<=0 or p_miles_per_currency_value<=0
     or p_referral_reward_percent<0 or p_referral_reward_percent>100 then
    raise exception 'Invalid Ober Millas configuration' using errcode='22023';
  end if;
  insert into public.ober_millas_country_settings(
    country_code,currency_code,is_program_enabled,is_earning_enabled,is_referrals_enabled,
    is_redemption_enabled,units_per_currency,miles_per_currency_value,referral_reward_percent,updated_by,updated_at
  ) values(
    p_country_code,upper(trim(p_currency_code)),p_program_enabled,p_earning_enabled,p_referrals_enabled,
    coalesce(p_redemption_enabled,false),p_units_per_currency,p_miles_per_currency_value,
    p_referral_reward_percent,v_user,now()
  )
  on conflict(country_code) do update set
    currency_code=excluded.currency_code,is_program_enabled=excluded.is_program_enabled,
    is_earning_enabled=excluded.is_earning_enabled,is_referrals_enabled=excluded.is_referrals_enabled,
    is_redemption_enabled=excluded.is_redemption_enabled,units_per_currency=excluded.units_per_currency,
    miles_per_currency_value=excluded.miles_per_currency_value,
    referral_reward_percent=excluded.referral_reward_percent,updated_by=v_user,updated_at=now();
  return jsonb_build_object('success',true);
end;
$$;
revoke all on function public.ober_millas_admin_update_country(char,text,boolean,boolean,boolean,boolean,numeric,numeric,numeric) from public,anon;
grant execute on function public.ober_millas_admin_update_country(char,text,boolean,boolean,boolean,boolean,numeric,numeric,numeric) to authenticated;

-- Grant the service-role booking boundary the extended payment mode; keep
-- direct passenger execution of the security-definer booking RPC disabled.
revoke all on function public.create_ride_from_fare_quote(uuid,uuid,text,numeric,numeric,text,numeric,numeric,smallint,text) from public,anon,authenticated;
grant execute on function public.create_ride_from_fare_quote(uuid,uuid,text,numeric,numeric,text,numeric,numeric,smallint,text) to service_role;
