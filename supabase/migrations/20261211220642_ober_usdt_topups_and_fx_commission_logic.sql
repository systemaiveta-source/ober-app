CREATE OR REPLACE FUNCTION public.ober_admin_set_country_wallet_settings(p_country_code text,p_usdt_to_local_rate numeric,p_minimum_topup_usdt numeric DEFAULT 1,p_accepted_networks text[] DEFAULT ARRAY['TRC20']::text[],p_is_enabled boolean DEFAULT true,p_rate_source text DEFAULT 'manual')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,auth AS $$
DECLARE v_country char(2);v_local text;v_row public.country_wallet_settings%rowtype;
BEGIN
 IF NOT public.ober_is_admin() THEN RAISE EXCEPTION 'Not authorized' USING errcode='42501';END IF;
 v_country:=upper(trim(p_country_code));
 SELECT default_currency_code INTO v_local FROM public.countries WHERE code=v_country AND is_enabled=true;
 IF NOT FOUND OR v_local IS NULL THEN RAISE EXCEPTION 'El país no está habilitado o no tiene moneda nacional.';END IF;
 IF p_usdt_to_local_rate IS NULL OR p_usdt_to_local_rate<=0 OR p_minimum_topup_usdt IS NULL OR p_minimum_topup_usdt<=0 THEN RAISE EXCEPTION 'Tipo de cambio o recarga mínima inválidos.';END IF;
 IF coalesce(array_length(p_accepted_networks,1),0)=0 OR EXISTS(SELECT 1 FROM unnest(p_accepted_networks) n WHERE upper(trim(n)) NOT IN('TRC20','ERC20','BEP20','POLYGON','SOLANA')) THEN RAISE EXCEPTION 'Red blockchain no admitida.';END IF;
 IF p_rate_source NOT IN('manual','external') THEN RAISE EXCEPTION 'Fuente de cambio inválida.';END IF;
 INSERT INTO public.country_wallet_settings(country_code,local_currency_code,usdt_to_local_rate,minimum_topup_usdt,accepted_networks,is_enabled,rate_source,updated_by,updated_at)
 VALUES(v_country,v_local,p_usdt_to_local_rate,p_minimum_topup_usdt,ARRAY(SELECT upper(trim(x)) FROM unnest(p_accepted_networks) x),p_is_enabled,p_rate_source,auth.uid(),now())
 ON CONFLICT(country_code) DO UPDATE SET local_currency_code=excluded.local_currency_code,usdt_to_local_rate=excluded.usdt_to_local_rate,
 minimum_topup_usdt=excluded.minimum_topup_usdt,accepted_networks=excluded.accepted_networks,is_enabled=excluded.is_enabled,
 rate_source=excluded.rate_source,updated_by=auth.uid(),updated_at=now() RETURNING * INTO v_row;
 RETURN to_jsonb(v_row);
END $$;
REVOKE ALL ON FUNCTION public.ober_admin_set_country_wallet_settings(text,numeric,numeric,text[],boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ober_admin_set_country_wallet_settings(text,numeric,numeric,text[],boolean,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.ober_get_country_wallet_settings(p_country_code text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,auth AS $$
DECLARE v_row public.country_wallet_settings%rowtype;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING errcode='42501';END IF;
 SELECT * INTO v_row FROM public.country_wallet_settings WHERE country_code=upper(trim(p_country_code)) AND is_enabled=true;
 IF NOT FOUND THEN RETURN jsonb_build_object('enabled',false);END IF;
 RETURN jsonb_build_object('enabled',true,'country_code',v_row.country_code,'wallet_currency_code',v_row.wallet_currency_code,
 'local_currency_code',v_row.local_currency_code,'usdt_to_local_rate',v_row.usdt_to_local_rate,
 'minimum_topup_usdt',v_row.minimum_topup_usdt,'accepted_networks',v_row.accepted_networks,'rate_source',v_row.rate_source);
END $$;
REVOKE ALL ON FUNCTION public.ober_get_country_wallet_settings(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ober_get_country_wallet_settings(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.ober_driver_submit_wallet_topup(p_payment_method_id uuid,p_amount_minor bigint,p_currency_code text,p_proof_path text,p_transaction_hash text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,auth,storage AS $$
DECLARE v_user uuid:=auth.uid();v_country char(2);v_cfg public.country_wallet_settings%rowtype;v_method public.platform_payment_methods%rowtype;v_network text;v_id uuid;
BEGIN
 IF v_user IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión nuevamente.';END IF;
 SELECT country_code INTO v_country FROM public.driver_profiles WHERE user_id=v_user AND onboarding_status='approved';
 IF NOT FOUND THEN RAISE EXCEPTION 'Tu perfil de conductor todavía no ha sido aprobado.';END IF;
 SELECT * INTO v_cfg FROM public.country_wallet_settings WHERE country_code=v_country AND is_enabled=true;
 IF NOT FOUND THEN RAISE EXCEPTION 'La billetera USDT todavía no está habilitada para tu país.';END IF;
 IF upper(coalesce(p_currency_code,''))<>'USDT' OR p_amount_minor IS NULL OR p_amount_minor<=0 THEN RAISE EXCEPTION 'La recarga debe estar expresada en USDT.';END IF;
 IF p_amount_minor<ceil(v_cfg.minimum_topup_usdt*1000000)::bigint THEN RAISE EXCEPTION 'La recarga mínima es % USDT.',v_cfg.minimum_topup_usdt;END IF;
 SELECT * INTO v_method FROM public.platform_payment_methods WHERE id=p_payment_method_id AND country_code=v_country AND is_active AND payment_type='crypto' AND upper(currency_code)='USDT';
 IF NOT FOUND THEN RAISE EXCEPTION 'No hay un método USDT activo para tu país.';END IF;
 v_network:=upper(coalesce(substring(v_method.instructions from 'Red:\\s*([^\\n]+)'), ''));
 IF v_network='' OR NOT(v_network=ANY(v_cfg.accepted_networks)) THEN RAISE EXCEPTION 'La red de este método no está habilitada.';END IF;
 IF p_transaction_hash IS NULL OR length(btrim(p_transaction_hash))<8 OR length(btrim(p_transaction_hash))>200 THEN RAISE EXCEPTION 'Debes indicar el hash TXID.';END IF;
 IF p_proof_path IS NULL OR split_part(p_proof_path,'/',1)<>v_user::text OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='ober-driver-private' AND name=p_proof_path) THEN RAISE EXCEPTION 'El comprobante no pertenece a tu cuenta o no se ha cargado.';END IF;
 INSERT INTO public.wallet_topup_requests(driver_user_id,payment_method_id,country_code,amount_minor,currency_code,proof_path,reference,status,amount_usdt_micro,fx_rate_usdt_to_local,local_currency_code,network_code)
 VALUES(v_user,p_payment_method_id,v_country,p_amount_minor,'USDT',p_proof_path,btrim(p_transaction_hash),'pending',p_amount_minor,v_cfg.usdt_to_local_rate,v_cfg.local_currency_code,v_network)
 RETURNING id INTO v_id;RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.ober_driver_submit_wallet_topup(uuid,bigint,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ober_driver_submit_wallet_topup(uuid,bigint,text,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.ober_apply_wallet_topup(p_request_id uuid,p_approve boolean,p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,auth AS $$
DECLARE v public.wallet_topup_requests%rowtype;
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
   INSERT INTO public.driver_wallets(driver_user_id,currency_code,balance_minor,balance_usdt_micro) VALUES(v.driver_user_id,'USDT',0,v.amount_usdt_micro)
   ON CONFLICT(driver_user_id) DO UPDATE SET currency_code='USDT',balance_usdt_micro=public.driver_wallets.balance_usdt_micro+excluded.balance_usdt_micro,updated_at=now();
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
REVOKE ALL ON FUNCTION public.ober_apply_wallet_topup(uuid,boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ober_apply_wallet_topup(uuid,boolean,text) TO authenticated;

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