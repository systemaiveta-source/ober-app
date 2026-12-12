-- Safely migrate legacy local-currency driver wallets to USDT when approving top-ups.
-- This keeps the old signed balance, records the conversion in the ledger, and credits
-- the new deposit exactly once inside the same transaction.

CREATE OR REPLACE FUNCTION public.ober_apply_wallet_topup(
  p_request_id uuid,
  p_approve boolean,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v public.wallet_topup_requests%rowtype;
  w public.driver_wallets%rowtype;
  c public.country_wallet_settings%rowtype;
  v_usdt_micro bigint;
  v_legacy_usdt_micro bigint;
  v_fx_rate numeric;
  v_local_currency text;
BEGIN
  IF NOT public.ober_is_admin() THEN
    RAISE EXCEPTION 'No tienes permisos de administrador para revisar recargas.' USING errcode='42501';
  END IF;
  IF p_approve IS NULL THEN
    RAISE EXCEPTION 'Debes indicar si apruebas o rechazas la recarga.';
  END IF;

  SELECT * INTO v FROM public.wallet_topup_requests WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró la solicitud de recarga.'; END IF;
  IF v.status<>'pending' THEN RAISE EXCEPTION 'Esta solicitud ya fue revisada.'; END IF;
  IF p_approve AND v.proof_path IS NULL THEN
    RAISE EXCEPTION 'Se requiere comprobante antes de acreditar la recarga.';
  END IF;

  IF v.currency_code='USDT' THEN
    IF v.amount_usdt_micro IS NULL OR v.amount_usdt_micro<=0
       OR v.fx_rate_usdt_to_local IS NULL OR v.fx_rate_usdt_to_local<=0
       OR v.local_currency_code IS NULL THEN
      RAISE EXCEPTION 'Los datos de conversión de la recarga USDT están incompletos.';
    END IF;
    IF p_approve AND nullif(btrim(v.reference),'') IS NULL THEN
      RAISE EXCEPTION 'Se requiere el TXID de la transacción.';
    END IF;

    IF p_approve THEN
      SELECT * INTO w FROM public.driver_wallets WHERE driver_user_id=v.driver_user_id FOR UPDATE;
      IF NOT FOUND THEN
        INSERT INTO public.driver_wallets(driver_user_id,currency_code,balance_minor,balance_usdt_micro)
        VALUES(v.driver_user_id,'USDT',0,v.amount_usdt_micro);
      ELSIF w.currency_code='USDT' THEN
        UPDATE public.driver_wallets
        SET balance_usdt_micro=coalesce(balance_usdt_micro,0)+v.amount_usdt_micro,updated_at=now()
        WHERE driver_user_id=v.driver_user_id;
      ELSIF w.currency_code=v.local_currency_code THEN
        v_legacy_usdt_micro:=round((w.balance_minor::numeric/100)/v.fx_rate_usdt_to_local*1000000)::bigint;
        IF v_legacy_usdt_micro<>0 THEN
          INSERT INTO public.wallet_transactions(
            driver_user_id,type,amount_minor,currency_code,status,description,
            amount_usdt_micro,local_amount_minor,local_currency_code,
            fx_rate_usdt_to_local,wallet_currency_code,local_commission_amount
          ) VALUES (
            v.driver_user_id,'adjustment',greatest(abs(v_legacy_usdt_micro),1),'USDT','posted',
            'Conversión única del saldo anterior a USDT al aprobar recarga',
            v_legacy_usdt_micro,w.balance_minor,w.currency_code,
            v.fx_rate_usdt_to_local,'USDT',w.balance_minor::numeric/100
          );
        END IF;
        UPDATE public.driver_wallets
        SET currency_code='USDT',balance_minor=0,
            balance_usdt_micro=v_legacy_usdt_micro+v.amount_usdt_micro,updated_at=now()
        WHERE driver_user_id=v.driver_user_id;
      ELSE
        RAISE EXCEPTION 'La moneda de la billetera anterior (%) no coincide con la moneda local de la solicitud (%). Requiere conciliación.',w.currency_code,v.local_currency_code;
      END IF;
    END IF;

    UPDATE public.wallet_topup_requests
    SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
        admin_note=p_note,reviewed_by=auth.uid(),reviewed_at=now()
    WHERE id=p_request_id;

    IF p_approve THEN
      INSERT INTO public.wallet_transactions(
        driver_user_id,type,amount_minor,currency_code,status,reference,description,
        amount_usdt_micro,local_currency_code,fx_rate_usdt_to_local,wallet_currency_code
      ) VALUES (
        v.driver_user_id,'topup',v.amount_usdt_micro,'USDT','posted',v.reference,
        'Recarga USDT aprobada · '||coalesce(v.network_code,'red no indicada'),
        v.amount_usdt_micro,v.local_currency_code,v.fx_rate_usdt_to_local,'USDT'
      );
    END IF;

    RETURN jsonb_build_object('id',p_request_id,
      'status',CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
      'amount_usdt_micro',v.amount_usdt_micro,'currency_code','USDT');
  END IF;

  SELECT * INTO c FROM public.country_wallet_settings
  WHERE country_code=v.country_code AND is_enabled=true;

  IF p_approve AND FOUND AND c.wallet_currency_code='USDT' THEN
    IF v.currency_code<>c.local_currency_code OR c.usdt_to_local_rate IS NULL OR c.usdt_to_local_rate<=0 THEN
      RAISE EXCEPTION 'La moneda local o el tipo de cambio de la billetera no coincide.';
    END IF;
    IF c.rate_source='external' AND (c.fx_updated_at IS NULL OR c.fx_updated_at<now()-interval '48 hours') THEN
      RAISE EXCEPTION 'El tipo de cambio está desactualizado; actualiza la cotización antes de aprobar.';
    END IF;

    v_fx_rate:=c.usdt_to_local_rate;
    v_local_currency:=c.local_currency_code;
    v_usdt_micro:=floor((v.amount_minor::numeric/100)/v_fx_rate*1000000)::bigint;
    IF v_usdt_micro<=0 THEN RAISE EXCEPTION 'El importe convertido es inferior a la precisión mínima de USDT.'; END IF;

    SELECT * INTO w FROM public.driver_wallets WHERE driver_user_id=v.driver_user_id FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO public.driver_wallets(driver_user_id,currency_code,balance_minor,balance_usdt_micro)
      VALUES(v.driver_user_id,'USDT',0,v_usdt_micro);
    ELSIF w.currency_code='USDT' THEN
      UPDATE public.driver_wallets
      SET balance_usdt_micro=coalesce(balance_usdt_micro,0)+v_usdt_micro,updated_at=now()
      WHERE driver_user_id=v.driver_user_id;
    ELSIF w.currency_code=v_local_currency THEN
      v_legacy_usdt_micro:=round((w.balance_minor::numeric/100)/v_fx_rate*1000000)::bigint;
      IF v_legacy_usdt_micro<>0 THEN
        INSERT INTO public.wallet_transactions(
          driver_user_id,type,amount_minor,currency_code,status,description,
          amount_usdt_micro,local_amount_minor,local_currency_code,
          fx_rate_usdt_to_local,wallet_currency_code,local_commission_amount
        ) VALUES (
          v.driver_user_id,'adjustment',greatest(abs(v_legacy_usdt_micro),1),'USDT','posted',
          'Conversión única del saldo anterior a USDT al aprobar recarga bancaria',
          v_legacy_usdt_micro,w.balance_minor,w.currency_code,
          v_fx_rate,'USDT',w.balance_minor::numeric/100
        );
      END IF;
      UPDATE public.driver_wallets
      SET currency_code='USDT',balance_minor=0,
          balance_usdt_micro=v_legacy_usdt_micro+v_usdt_micro,updated_at=now()
      WHERE driver_user_id=v.driver_user_id;
    ELSE
      RAISE EXCEPTION 'La moneda de la billetera anterior (%) no coincide con la moneda local configurada (%). Requiere conciliación.',w.currency_code,v_local_currency;
    END IF;

    UPDATE public.wallet_topup_requests
    SET status='approved',admin_note=p_note,reviewed_by=auth.uid(),reviewed_at=now()
    WHERE id=p_request_id;

    INSERT INTO public.wallet_transactions(
      driver_user_id,type,amount_minor,currency_code,status,reference,description,
      amount_usdt_micro,local_amount_minor,local_currency_code,
      fx_rate_usdt_to_local,wallet_currency_code
    ) VALUES (
      v.driver_user_id,'topup',v_usdt_micro,'USDT','posted',v.reference,
      'Recarga bancaria aprobada y convertida a USDT',
      v_usdt_micro,v.amount_minor,v.currency_code,v_fx_rate,'USDT'
    );

    RETURN jsonb_build_object('id',p_request_id,'status','approved',
      'amount_usdt_micro',v_usdt_micro,'local_amount_minor',v.amount_minor,
      'local_currency_code',v.currency_code,'fx_rate_usdt_to_local',v_fx_rate,
      'wallet_currency_code','USDT','legacy_balance_converted',true);
  END IF;

  IF p_approve THEN
    INSERT INTO public.driver_wallets(driver_user_id,currency_code,balance_minor)
    VALUES(v.driver_user_id,v.currency_code,v.amount_minor)
    ON CONFLICT(driver_user_id) DO UPDATE
      SET balance_minor=public.driver_wallets.balance_minor+excluded.balance_minor,updated_at=now()
      WHERE public.driver_wallets.currency_code=excluded.currency_code;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'La moneda de la billetera existente no coincide con la moneda de la recarga.';
    END IF;
    INSERT INTO public.wallet_transactions(
      driver_user_id,type,amount_minor,currency_code,status,reference,description
    ) VALUES (
      v.driver_user_id,'topup',v.amount_minor,v.currency_code,'posted',v.reference,
      'Recarga bancaria aprobada'
    );
  END IF;

  UPDATE public.wallet_topup_requests
  SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
      admin_note=p_note,reviewed_by=auth.uid(),reviewed_at=now()
  WHERE id=p_request_id;

  RETURN jsonb_build_object('id',p_request_id,'status',CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END);
END
$function$;

REVOKE ALL ON FUNCTION public.ober_apply_wallet_topup(uuid,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ober_apply_wallet_topup(uuid,boolean,text) TO authenticated;
