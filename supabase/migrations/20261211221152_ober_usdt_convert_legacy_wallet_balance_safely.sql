CREATE OR REPLACE FUNCTION public.ober_apply_wallet_topup(p_request_id uuid,p_approve boolean,p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,auth AS $$
DECLARE v public.wallet_topup_requests%rowtype;w public.driver_wallets%rowtype;v_converted bigint;
BEGIN
 IF NOT public.ober_is_admin() THEN RAISE EXCEPTION 'Not authorized' USING errcode='42501';END IF;
 SELECT * INTO v FROM public.wallet_topup_requests WHERE id=p_request_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Top-up request not found';END IF;
 IF v.status<>'pending' THEN RAISE EXCEPTION 'Top-up request already reviewed';END IF;
 IF v.currency_code='USDT' THEN
  IF v.amount_usdt_micro IS NULL OR v.amount_usdt_micro<=0 OR v.fx_rate_usdt_to_local IS NULL THEN RAISE EXCEPTION 'Datos de conversión incompletos.';END IF;
  IF p_approve AND (v.proof_path IS NULL OR v.reference IS NULL) THEN RAISE EXCEPTION 'Se requiere comprobante y TXID.';END IF;
  UPDATE public.wallet_topup_requests SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,admin_note=p_note,reviewed_by=auth.uid(),reviewed_at=now() WHERE id=p_request_id;
  IF p_approve THEN
   SELECT * INTO w FROM public.driver_wallets WHERE driver_user_id=v.driver_user_id FOR UPDATE;
   IF NOT FOUND THEN
    INSERT INTO public.driver_wallets(driver_user_id,currency_code,balance_minor,balance_usdt_micro) VALUES(v.driver_user_id,'USDT',0,v.amount_usdt_micro);
   ELSIF w.currency_code<>'USDT' THEN
    v_converted:=round((w.balance_minor::numeric/100)/v.fx_rate_usdt_to_local*1000000)::bigint;
    IF v_converted<>0 THEN
     INSERT INTO public.wallet_transactions(driver_user_id,type,amount_minor,currency_code,status,description,amount_usdt_micro,local_amount_minor,local_currency_code,fx_rate_usdt_to_local,wallet_currency_code,local_commission_amount)
     VALUES(v.driver_user_id,'adjustment',abs(v_converted),'USDT','posted','Conversión única del saldo anterior a USDT',v_converted,w.balance_minor,w.currency_code,v.fx_rate_usdt_to_local,'USDT',w.balance_minor::numeric/100);
    END IF;
    UPDATE public.driver_wallets SET currency_code='USDT',balance_minor=0,balance_usdt_micro=v_converted+v.amount_usdt_micro,updated_at=now() WHERE driver_user_id=v.driver_user_id;
   ELSE
    UPDATE public.driver_wallets SET balance_usdt_micro=balance_usdt_micro+v.amount_usdt_micro,updated_at=now() WHERE driver_user_id=v.driver_user_id;
   END IF;
   INSERT INTO public.wallet_transactions(driver_user_id,type,amount_minor,currency_code,status,reference,description,amount_usdt_micro,local_currency_code,fx_rate_usdt_to_local,wallet_currency_code)
   VALUES(v.driver_user_id,'topup',v.amount_usdt_micro,'USDT','posted',v.reference,'Recarga USDT aprobada · '||coalesce(v.network_code,'red no indicada'),v.amount_usdt_micro,v.local_currency_code,v.fx_rate_usdt_to_local,'USDT');
  END IF;
  RETURN jsonb_build_object('id',p_request_id,'status',CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,'amount_usdt_micro',v.amount_usdt_micro);
 END IF;
 IF p_approve AND v.proof_path IS NULL THEN RAISE EXCEPTION 'Payment proof is required before credit can be approved';END IF;
 UPDATE public.wallet_topup_requests SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,admin_note=p_note,reviewed_by=auth.uid(),reviewed_at=now() WHERE id=p_request_id;
 IF p_approve THEN
  INSERT INTO public.driver_wallets(driver_user_id,currency_code,balance_minor) VALUES(v.driver_user_id,v.currency_code,v.amount_minor)
  ON CONFLICT(driver_user_id) DO UPDATE SET balance_minor=public.driver_wallets.balance_minor+excluded.balance_minor,updated_at=now()
  WHERE public.driver_wallets.currency_code=excluded.currency_code;
  IF NOT FOUND THEN RAISE EXCEPTION 'Wallet currency mismatch; reconcile before approval';END IF;
  INSERT INTO public.wallet_transactions(driver_user_id,type,amount_minor,currency_code,status,reference,description) VALUES(v.driver_user_id,'topup',v.amount_minor,v.currency_code,'posted',v.reference,'Recarga aprobada');
 END IF;
 RETURN jsonb_build_object('id',p_request_id,'status',CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END);
END $$;