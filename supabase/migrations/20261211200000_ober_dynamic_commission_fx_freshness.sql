-- Ensure USDT wallet commissions use a current automatic USD/local FX snapshot.
-- Manual rates remain supported; externally managed rates must be refreshed within 48 hours.
create or replace function public.ober_check_driver_wallet_before_accept()
returns trigger language plpgsql security definer set search_path=public,auth as $$
declare
  r public.platform_commissions%rowtype;
  w public.driver_wallets%rowtype;
  c public.country_wallet_settings%rowtype;
  fee numeric;
  need bigint;
begin
  if new.status='accepted' and old.status<>'accepted' and new.driver_user_id is not null then
    select * into r from public.platform_commissions
      where country_code=new.country_code and service_code=new.service_code and is_active;
    if not found then raise exception 'Platform commission is not configured for this market and service'; end if;

    select * into w from public.driver_wallets where driver_user_id=new.driver_user_id for update;
    select * into c from public.country_wallet_settings
      where country_code=new.country_code and is_enabled;

    if found then
      if c.rate_source='external' and (c.fx_updated_at is null or c.fx_updated_at < now()-interval '48 hours') then
        raise exception 'Tipo de cambio desactualizado para %. No se puede aceptar el servicio hasta actualizar la tasa.', c.local_currency_code;
      end if;
      if c.usdt_to_local_rate<=0 then raise exception 'Tipo de cambio inválido para la billetera USDT.'; end if;
      fee:=greatest(r.minimum_commission_minor::numeric,
        coalesce(new.estimated_fare_minor,0)::numeric*r.commission_bps/
        (power(10::numeric,coalesce(new.currency_exponent,2))*10000));
      need:=ceil(fee/c.usdt_to_local_rate*1000000)::bigint;
      if w.driver_user_id is null or w.currency_code<>'USDT' or w.balance_usdt_micro<need then
        raise exception 'Saldo USDT insuficiente. Recarga tu billetera para recibir viajes.';
      end if;
    else
      need:=greatest(r.minimum_commission_minor*100,
        ceil(coalesce(new.estimated_fare_minor,0)::numeric*r.commission_bps*100/
        (power(10::numeric,coalesce(new.currency_exponent,2))*10000))::bigint);
      if w.driver_user_id is null or w.currency_code<>new.currency_code or w.balance_minor<need then
        raise exception 'Insufficient OBER wallet balance or currency mismatch.';
      end if;
    end if;
  end if;
  return new;
end $$;

create or replace function public.ober_debit_trip_commission()
returns trigger language plpgsql security definer set search_path=public,auth as $$
declare
  r public.platform_commissions%rowtype;
  w public.driver_wallets%rowtype;
  c public.country_wallet_settings%rowtype;
  base bigint;
  fee_local numeric;
  fee_usdt bigint;
  tx uuid;
  fee bigint;
begin
  if new.status='completed' and old.status<>'completed' and new.driver_user_id is not null then
    if exists(select 1 from public.wallet_transactions where ride_id=new.id and type='commission') then return new; end if;

    select * into r from public.platform_commissions
      where country_code=new.country_code and service_code=new.service_code and is_active;
    if not found then raise exception 'Platform commission is not configured for this market and service'; end if;

    base:=coalesce(new.final_fare_minor,new.estimated_fare_minor,0);
    if base<0 then raise exception 'Importe del servicio inválido.'; end if;

    select * into w from public.driver_wallets where driver_user_id=new.driver_user_id for update;
    select * into c from public.country_wallet_settings
      where country_code=new.country_code and is_enabled;

    if found then
      if c.rate_source='external' and (c.fx_updated_at is null or c.fx_updated_at < now()-interval '48 hours') then
        raise exception 'Tipo de cambio desactualizado para %. No se puede debitar la comisión hasta actualizar la tasa.', c.local_currency_code;
      end if;
      if c.usdt_to_local_rate<=0 then raise exception 'Tipo de cambio inválido para la billetera USDT.'; end if;

      fee_local:=greatest(r.minimum_commission_minor::numeric,
        base::numeric*r.commission_bps/
        (power(10::numeric,coalesce(new.currency_exponent,2))*10000));
      fee_usdt:=ceil(fee_local/c.usdt_to_local_rate*1000000)::bigint;
      if w.driver_user_id is null or w.currency_code<>'USDT' or w.balance_usdt_micro<fee_usdt then
        raise exception 'Saldo USDT insuficiente para cobrar la comisión.';
      end if;

      if fee_usdt>0 then
        insert into public.wallet_transactions(
          driver_user_id,ride_id,type,amount_minor,currency_code,status,description,
          amount_usdt_micro,local_amount_minor,local_currency_code,fx_rate_usdt_to_local,
          commission_bps_snapshot,wallet_currency_code,local_commission_amount
        ) values (
          new.driver_user_id,new.id,'commission',fee_usdt,'USDT','posted',
          'Comisión ober '||(r.commission_bps::numeric/100)::text||'% · conversión desde '||c.local_currency_code,
          fee_usdt,ceil(fee_local*power(10::numeric,coalesce(new.currency_exponent,2)))::bigint,
          c.local_currency_code,c.usdt_to_local_rate,r.commission_bps,'USDT',fee_local
        ) on conflict(ride_id,type) do nothing returning id into tx;
        if tx is not null then
          update public.driver_wallets set balance_usdt_micro=balance_usdt_micro-fee_usdt,updated_at=now()
            where driver_user_id=new.driver_user_id;
        end if;
      end if;
    else
      fee:=greatest(r.minimum_commission_minor*100,
        ceil(base::numeric*r.commission_bps*100/
        (power(10::numeric,coalesce(new.currency_exponent,2))*10000))::bigint);
      if w.driver_user_id is null or w.currency_code<>new.currency_code or w.balance_minor<fee then
        raise exception 'Insufficient OBER wallet balance or currency mismatch.';
      end if;
      if fee>0 then
        insert into public.wallet_transactions(driver_user_id,ride_id,type,amount_minor,currency_code,status,description)
        values(new.driver_user_id,new.id,'commission',fee,w.currency_code,'posted',
          'Comisión ober por servicio completado ('||(r.commission_bps::numeric/100)::text||'%)')
        on conflict(ride_id,type) do nothing returning id into tx;
        if tx is not null then
          update public.driver_wallets set balance_minor=balance_minor-fee,updated_at=now()
            where driver_user_id=new.driver_user_id;
        end if;
      end if;
    end if;
  end if;
  return new;
end $$;
