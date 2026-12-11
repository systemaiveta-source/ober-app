create or replace function public.ober_check_driver_wallet_before_accept()
returns trigger language plpgsql security definer set search_path to 'public','auth'
as $function$
declare v_rate public.platform_commissions%rowtype; v_balance public.driver_wallets%rowtype; v_required bigint;
begin
 if new.status='accepted' and old.status<>'accepted' and new.driver_user_id is not null then
  select * into v_rate from public.platform_commissions where country_code=new.country_code and service_code=new.service_code and is_active=true;
  if not found then raise exception 'Platform commission is not configured for this market and service' using errcode='22023'; end if;
  -- Keep fractional commission precision in wallet cents; minimum commission is configured in whole fare units.
  v_required:=greatest(v_rate.minimum_commission_minor*100,
    ceil((coalesce(new.estimated_fare_minor,0)::numeric*v_rate.commission_bps::numeric*100)/10000)::bigint);
  select * into v_balance from public.driver_wallets where driver_user_id=new.driver_user_id for update;
  if not found or v_balance.currency_code<>new.currency_code or v_balance.balance_minor<v_required then
   raise exception 'Insufficient OBER wallet balance or currency mismatch. Recharge to receive trips.' using errcode='23514';
  end if;
 end if;
 return new;
end;
$function$;

create or replace function public.ober_debit_trip_commission()
returns trigger language plpgsql security definer set search_path to 'public','auth'
as $function$
declare v_rate public.platform_commissions%rowtype; v_balance public.driver_wallets%rowtype;
 v_base bigint; v_fee bigint; v_transaction_id uuid;
begin
 if new.status='completed' and old.status<>'completed' and new.driver_user_id is not null then
  if exists(select 1 from public.wallet_transactions where ride_id=new.id and type='commission') then return new; end if;
  select * into v_rate from public.platform_commissions where country_code=new.country_code and service_code=new.service_code and is_active=true;
  if not found then raise exception 'Platform commission is not configured for this market and service' using errcode='22023'; end if;
  v_base:=coalesce(new.final_fare_minor,new.estimated_fare_minor,0);
  -- Compute the percentage at cent precision instead of rounding the fare percentage up to a whole córdoba.
  v_fee:=greatest(v_rate.minimum_commission_minor*100,
    ceil((v_base::numeric*v_rate.commission_bps::numeric*100)/10000)::bigint);
  select * into v_balance from public.driver_wallets where driver_user_id=new.driver_user_id for update;
  if not found or v_balance.currency_code<>new.currency_code or v_balance.balance_minor<v_fee then
   raise exception 'Insufficient OBER wallet balance or currency mismatch. Recharge to continue.' using errcode='23514';
  end if;
  if v_fee>0 then
   insert into public.wallet_transactions(driver_user_id,ride_id,type,amount_minor,currency_code,status,description)
   values(new.driver_user_id,new.id,'commission',v_fee,v_balance.currency_code,'posted',
     'Comisión OBER por viaje completado ('||(v_rate.commission_bps::numeric/100)::text||'%)')
   on conflict(ride_id) where type='commission' and ride_id is not null do nothing returning id into v_transaction_id;
   if v_transaction_id is not null then
    update public.driver_wallets set balance_minor=balance_minor-v_fee,updated_at=now() where driver_user_id=new.driver_user_id;
   end if;
  end if;
 end if;
 return new;
end;
$function$;
