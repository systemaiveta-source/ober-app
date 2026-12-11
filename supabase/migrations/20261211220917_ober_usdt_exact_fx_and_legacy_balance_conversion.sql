ALTER TABLE public.wallet_transactions ADD COLUMN IF NOT EXISTS local_commission_amount numeric(20,8);
-- Exact commission amount is retained in local major units (including fractions such as NIO 35.80),
-- then converted to USDT micro-units using the rate current when the ride is completed.
CREATE OR REPLACE FUNCTION public.ober_check_driver_wallet_before_accept()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,auth AS $$
DECLARE r public.platform_commissions%rowtype;w public.driver_wallets%rowtype;c public.country_wallet_settings%rowtype;fee numeric;need bigint;
BEGIN
 IF new.status='accepted' AND old.status<>'accepted' AND new.driver_user_id IS NOT NULL THEN
  SELECT * INTO r FROM public.platform_commissions WHERE country_code=new.country_code AND service_code=new.service_code AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Platform commission is not configured for this market and service';END IF;
  SELECT * INTO w FROM public.driver_wallets WHERE driver_user_id=new.driver_user_id FOR UPDATE;
  SELECT * INTO c FROM public.country_wallet_settings WHERE country_code=new.country_code AND is_enabled;
  IF FOUND THEN
   fee:=greatest(r.minimum_commission_minor::numeric,coalesce(new.estimated_fare_minor,0)::numeric*r.commission_bps/(power(10::numeric,coalesce(new.currency_exponent,2))*10000));
   need:=ceil(fee/c.usdt_to_local_rate*1000000)::bigint;
   IF w.driver_user_id IS NULL OR w.currency_code<>'USDT' OR w.balance_usdt_micro<need THEN RAISE EXCEPTION 'Saldo USDT insuficiente. Recarga tu billetera para recibir viajes.';END IF;
  ELSE
   need:=greatest(r.minimum_commission_minor*100,ceil(coalesce(new.estimated_fare_minor,0)::numeric*r.commission_bps*100/(power(10::numeric,coalesce(new.currency_exponent,2))*10000))::bigint);
   IF w.driver_user_id IS NULL OR w.currency_code<>new.currency_code OR w.balance_minor<need THEN RAISE EXCEPTION 'Insufficient OBER wallet balance or currency mismatch.';END IF;
  END IF;
 END IF;RETURN new;
END $$;
CREATE OR REPLACE FUNCTION public.ober_debit_trip_commission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,auth AS $$
DECLARE r public.platform_commissions%rowtype;w public.driver_wallets%rowtype;c public.country_wallet_settings%rowtype;base bigint;fee_local numeric;fee_usdt bigint;tx uuid;fee bigint;
BEGIN
 IF new.status='completed' AND old.status<>'completed' AND new.driver_user_id IS NOT NULL THEN
  IF EXISTS(SELECT 1 FROM public.wallet_transactions WHERE ride_id=new.id AND type='commission') THEN RETURN new;END IF;
  SELECT * INTO r FROM public.platform_commissions WHERE country_code=new.country_code AND service_code=new.service_code AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Platform commission is not configured for this market and service';END IF;
  base:=coalesce(new.final_fare_minor,new.estimated_fare_minor,0);
  SELECT * INTO w FROM public.driver_wallets WHERE driver_user_id=new.driver_user_id FOR UPDATE;
  SELECT * INTO c FROM public.country_wallet_settings WHERE country_code=new.country_code AND is_enabled;
  IF FOUND THEN
   fee_local:=greatest(r.minimum_commission_minor::numeric,base::numeric*r.commission_bps/(power(10::numeric,coalesce(new.currency_exponent,2))*10000));
   fee_usdt:=ceil(fee_local/c.usdt_to_local_rate*1000000)::bigint;
   IF w.currency_code<>'USDT' OR w.balance_usdt_micro<fee_usdt THEN RAISE EXCEPTION 'Saldo USDT insuficiente para cobrar la comisión.';END IF;
   IF fee_usdt>0 THEN
    INSERT INTO public.wallet_transactions(driver_user_id,ride_id,type,amount_minor,currency_code,status,description,amount_usdt_micro,local_amount_minor,local_currency_code,fx_rate_usdt_to_local,commission_bps_snapshot,wallet_currency_code,local_commission_amount)
    VALUES(new.driver_user_id,new.id,'commission',fee_usdt,'USDT','posted','Comisión OBER '||(r.commission_bps::numeric/100)::text||'% · conversión desde '||c.local_currency_code,
      fee_usdt,ceil(fee_local*power(10::numeric,coalesce(new.currency_exponent,2)))::bigint,c.local_currency_code,c.usdt_to_local_rate,r.commission_bps,'USDT',fee_local)
    ON CONFLICT(ride_id,type) DO NOTHING RETURNING id INTO tx;
    IF tx IS NOT NULL THEN UPDATE public.driver_wallets SET balance_usdt_micro=balance_usdt_micro-fee_usdt,updated_at=now() WHERE driver_user_id=new.driver_user_id;END IF;
   END IF;
  ELSE
   fee:=greatest(r.minimum_commission_minor*100,ceil(base::numeric*r.commission_bps*100/(power(10::numeric,coalesce(new.currency_exponent,2))*10000))::bigint);
   IF w.currency_code<>new.currency_code OR w.balance_minor<fee THEN RAISE EXCEPTION 'Insufficient OBER wallet balance or currency mismatch.';END IF;
   IF fee>0 THEN
    INSERT INTO public.wallet_transactions(driver_user_id,ride_id,type,amount_minor,currency_code,status,description) VALUES(new.driver_user_id,new.id,'commission',fee,w.currency_code,'posted','Comisión OBER por viaje completado ('||(r.commission_bps::numeric/100)::text||'%)')
    ON CONFLICT(ride_id,type) DO NOTHING RETURNING id INTO tx;
    IF tx IS NOT NULL THEN UPDATE public.driver_wallets SET balance_minor=balance_minor-fee,updated_at=now() WHERE driver_user_id=new.driver_user_id;END IF;
   END IF;
  END IF;
 END IF;RETURN new;
END $$;