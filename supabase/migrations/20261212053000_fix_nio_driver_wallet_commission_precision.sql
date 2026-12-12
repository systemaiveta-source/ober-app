CREATE OR REPLACE FUNCTION public.ober_debit_trip_commission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  r public.platform_commissions%rowtype;
  w public.driver_wallets%rowtype;
  c public.country_wallet_settings%rowtype;
  base bigint;
  fee_local numeric;
  fee_usdt bigint;
  fee_local_minor bigint;
  reserve_usdt bigint := 0;
  tx uuid;
  fee bigint;
BEGIN
  IF new.status='completed' AND old.status<>'completed' AND new.driver_user_id IS NOT NULL THEN
    IF EXISTS(SELECT 1 FROM public.wallet_transactions WHERE ride_id=new.id AND type='commission') THEN RETURN new; END IF;
    SELECT * INTO r FROM public.platform_commissions WHERE country_code=new.country_code AND service_code=new.service_code AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Platform commission is not configured for this market and service'; END IF;
    base:=coalesce(new.final_fare_minor,new.estimated_fare_minor,0);
    IF base<0 THEN RAISE EXCEPTION 'Importe del servicio inválido.'; END IF;
    SELECT * INTO w FROM public.driver_wallets WHERE driver_user_id=new.driver_user_id FOR UPDATE;
    SELECT * INTO c FROM public.country_wallet_settings WHERE country_code=new.country_code AND is_enabled;
    IF FOUND THEN
      IF c.rate_source='external' AND (c.fx_updated_at IS NULL OR c.fx_updated_at<now()-interval '48 hours') THEN
        RAISE EXCEPTION 'Tipo de cambio desactualizado para %. No se puede debitar la comisión hasta actualizar la tasa.',c.local_currency_code;
      END IF;
      IF c.usdt_to_local_rate<=0 THEN RAISE EXCEPTION 'Tipo de cambio inválido para la billetera.'; END IF;
      fee_local:=greatest(r.minimum_commission_minor::numeric,base::numeric*r.commission_bps/(power(10::numeric,coalesce(new.currency_exponent,2))*10000));
      fee_usdt:=ceil(fee_local/c.usdt_to_local_rate*1000000)::bigint;
      -- Local driver wallets store hundredths even if the fare currency has exponent 0.
      fee_local_minor:=ceil(fee_local*100)::bigint;
      IF w.driver_user_id IS NULL THEN RAISE EXCEPTION 'No existe una billetera activa para el conductor.'; END IF;
      IF new.country_code='NI' AND c.local_currency_code='NIO' THEN reserve_usdt:=ceil(50/c.usdt_to_local_rate*1000000)::bigint; END IF;
      IF coalesce(w.balance_usdt_micro,0)>=greatest(fee_usdt,reserve_usdt) THEN
        INSERT INTO public.wallet_transactions(driver_user_id,ride_id,type,amount_minor,currency_code,status,description,amount_usdt_micro,local_amount_minor,local_currency_code,fx_rate_usdt_to_local,commission_bps_snapshot,wallet_currency_code,local_commission_amount)
        VALUES(new.driver_user_id,new.id,'commission',fee_usdt,'USDT','posted','Comisión ober · débito exclusivo en USDT',fee_usdt,fee_local_minor,c.local_currency_code,c.usdt_to_local_rate,r.commission_bps,'USDT',fee_local)
        ON CONFLICT(ride_id,type) DO NOTHING RETURNING id INTO tx;
        IF tx IS NOT NULL THEN UPDATE public.driver_wallets SET balance_usdt_micro=balance_usdt_micro-fee_usdt,updated_at=now() WHERE driver_user_id=new.driver_user_id; END IF;
      ELSIF coalesce(w.balance_minor,0)>=greatest(fee_local_minor,CASE WHEN new.country_code='NI' AND c.local_currency_code='NIO' THEN 5000::bigint ELSE 0::bigint END) THEN
        INSERT INTO public.wallet_transactions(driver_user_id,ride_id,type,amount_minor,currency_code,status,description,local_amount_minor,local_currency_code,fx_rate_usdt_to_local,commission_bps_snapshot,wallet_currency_code,local_commission_amount)
        VALUES(new.driver_user_id,new.id,'commission',fee_local_minor,c.local_currency_code,'posted','Comisión ober · débito exclusivo en moneda local',fee_local_minor,c.local_currency_code,c.usdt_to_local_rate,r.commission_bps,c.local_currency_code,fee_local)
        ON CONFLICT(ride_id,type) DO NOTHING RETURNING id INTO tx;
        IF tx IS NOT NULL THEN UPDATE public.driver_wallets SET balance_minor=balance_minor-fee_local_minor,updated_at=now() WHERE driver_user_id=new.driver_user_id; END IF;
      ELSE
        RAISE EXCEPTION 'Saldo insuficiente: la comisión completa debe cobrarse de una sola billetera; no se mezclan NIO y USDT.';
      END IF;
    ELSE
      fee:=greatest(r.minimum_commission_minor*100,ceil(base::numeric*r.commission_bps*100/(power(10::numeric,coalesce(new.currency_exponent,2))*10000))::bigint);
      IF w.driver_user_id IS NULL OR w.currency_code<>new.currency_code THEN RAISE EXCEPTION 'Moneda de billetera incompatible con el viaje.'; END IF;
      IF fee>0 THEN
        INSERT INTO public.wallet_transactions(driver_user_id,ride_id,type,amount_minor,currency_code,status,description)
        VALUES(new.driver_user_id,new.id,'commission',fee,w.currency_code,'posted','Comisión ober por servicio completado ('||(r.commission_bps::numeric/100)::text||'%)')
        ON CONFLICT(ride_id,type) DO NOTHING RETURNING id INTO tx;
        IF tx IS NOT NULL THEN UPDATE public.driver_wallets SET balance_minor=balance_minor-fee,updated_at=now() WHERE driver_user_id=new.driver_user_id; END IF;
      END IF;
    END IF;
  END IF;
  RETURN new;
END;
$function$;

-- Reconcile prior NIO commissions that were stored in whole units instead of hundredths.
WITH deltas AS (
  SELECT driver_user_id,sum(ceil(local_commission_amount*100)::bigint-amount_minor)::bigint AS delta
  FROM public.wallet_transactions
  WHERE type='commission' AND currency_code='NIO' AND local_currency_code='NIO'
    AND local_commission_amount IS NOT NULL
    AND amount_minor<>ceil(local_commission_amount*100)::bigint
  GROUP BY driver_user_id
)
UPDATE public.wallet_transactions
SET amount_minor=ceil(local_commission_amount*100)::bigint,
    local_amount_minor=ceil(local_commission_amount*100)::bigint,
    description='Comisión ober · débito en córdobas (precisión de centavos)'
WHERE type='commission' AND currency_code='NIO' AND local_currency_code='NIO'
  AND local_commission_amount IS NOT NULL
  AND amount_minor<>ceil(local_commission_amount*100)::bigint;

WITH deltas AS (
  SELECT driver_user_id,sum(ceil(local_commission_amount*100)::bigint-amount_minor)::bigint AS delta
  FROM public.wallet_transactions
  WHERE type='commission' AND currency_code='NIO' AND local_currency_code='NIO'
    AND local_commission_amount IS NOT NULL
    AND amount_minor<>ceil(local_commission_amount*100)::bigint
  GROUP BY driver_user_id
)
UPDATE public.driver_wallets w SET balance_minor=w.balance_minor-d.delta,updated_at=now()
FROM deltas d WHERE w.driver_user_id=d.driver_user_id;
