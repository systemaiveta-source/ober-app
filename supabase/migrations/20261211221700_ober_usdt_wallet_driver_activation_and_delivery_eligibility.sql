CREATE OR REPLACE FUNCTION public.ober_set_driver_availability(p_available boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE u uuid:=auth.uid();pr public.driver_profiles%rowtype;b bigint;
BEGIN
 IF u IS NULL THEN RAISE EXCEPTION 'Authentication required' USING errcode='28000';END IF;
 SELECT * INTO pr FROM public.driver_profiles WHERE user_id=u FOR UPDATE;
 IF NOT FOUND OR pr.onboarding_status<>'approved' OR pr.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Driver account is not approved for operation' USING errcode='42501';END IF;
 IF EXISTS(SELECT 1 FROM public.ride_requests WHERE driver_user_id=u AND status IN('accepted','driver_arriving','in_progress')) THEN RAISE EXCEPTION 'Complete or resolve the active trip before changing availability' USING errcode='55000';END IF;
 IF p_available THEN
  IF NOT EXISTS(SELECT 1 FROM public.driver_vehicles WHERE driver_user_id=u AND verification_status='approved' AND is_active=true) THEN RAISE EXCEPTION 'At least one approved active vehicle is required' USING errcode='42501';END IF;
  SELECT CASE WHEN currency_code='USDT' THEN balance_usdt_micro ELSE balance_minor END INTO b FROM public.driver_wallets WHERE driver_user_id=u FOR UPDATE;
  IF coalesce(b,0)<=0 THEN RAISE EXCEPTION 'A positive OBER wallet balance is required' USING errcode='23514';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.driver_live_locations WHERE driver_user_id=u AND recorded_at>=now()-interval '90 seconds') THEN RAISE EXCEPTION 'A recent GPS location is required to go online' USING errcode='22023';END IF;
  UPDATE public.driver_profiles SET availability_status='available',updated_at=now() WHERE user_id=u;
 ELSE UPDATE public.driver_profiles SET availability_status='offline',updated_at=now() WHERE user_id=u;END IF;
 RETURN jsonb_build_object('available',p_available,'availability_status',CASE WHEN p_available THEN 'available' ELSE 'offline' END);
END $$;

CREATE OR REPLACE FUNCTION public.ober_has_available_delivery_driver_near(p_country_code character,p_pickup_latitude double precision,p_pickup_longitude double precision)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT EXISTS(SELECT 1 FROM public.driver_profiles dp JOIN public.driver_vehicles dv ON dv.driver_user_id=dp.user_id
 JOIN public.driver_live_locations dl ON dl.driver_user_id=dp.user_id JOIN public.driver_wallets dw ON dw.driver_user_id=dp.user_id
 JOIN public.market_settings ms ON ms.country_code=dp.country_code
 WHERE dp.country_code=p_country_code AND dp.onboarding_status='approved' AND dp.availability_status='available' AND dp.archived_at IS NULL
 AND ms.is_enabled AND ms.enabled_service_codes @> ARRAY['delivery']::text[] AND dv.service_code='delivery'
 AND dv.verification_status='approved' AND dv.is_active
 AND CASE WHEN dw.currency_code='USDT' THEN dw.balance_usdt_micro>0 ELSE dw.balance_minor>0 END
 AND dl.recorded_at>=now()-interval '90 seconds' AND dl.recorded_at<=now()+interval '30 seconds'
 AND 6371.0088*2*asin(sqrt(power(sin(radians(p_pickup_latitude-dl.latitude)/2),2)+cos(radians(dl.latitude))*cos(radians(p_pickup_latitude))*power(sin(radians(p_pickup_longitude-dl.longitude)/2),2)))<=least(100,greatest(1,coalesce(ms.driver_dispatch_radius_km,25)))
 AND NOT EXISTS(SELECT 1 FROM public.ride_requests rr WHERE rr.driver_user_id=dp.user_id AND rr.status IN('accepted','driver_arriving','in_progress'))
 AND NOT EXISTS(SELECT 1 FROM public.external_delivery_orders eo WHERE eo.assigned_driver_user_id=dp.user_id AND eo.status IN('accepted','at_pickup','picked_up','in_transit')));
$$;

CREATE OR REPLACE FUNCTION public.ober_accept_external_delivery(p_order_id uuid,p_driver_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE o public.external_delivery_orders%rowtype;m public.market_settings%rowtype;vid uuid;vservice text;
BEGIN
 SELECT * INTO o FROM public.external_delivery_orders WHERE id=p_order_id FOR UPDATE;
 IF NOT FOUND OR o.status<>'searching' OR o.assigned_driver_user_id IS NOT NULL THEN RAISE EXCEPTION 'Delivery offer is no longer available' USING errcode='40001';END IF;
 SELECT * INTO m FROM public.market_settings WHERE country_code=o.country_code AND is_enabled;
 IF NOT FOUND OR NOT(m.enabled_service_codes @> ARRAY['delivery']::text[]) THEN RAISE EXCEPTION 'Delivery is disabled in this market' USING errcode='42501';END IF;
 SELECT dv.id,dv.service_code INTO vid,vservice FROM public.driver_profiles dp
 JOIN public.driver_vehicles dv ON dv.driver_user_id=dp.user_id JOIN public.driver_live_locations dl ON dl.driver_user_id=dp.user_id
 JOIN public.driver_wallets dw ON dw.driver_user_id=dp.user_id
 WHERE dp.user_id=p_driver_user_id AND dp.country_code=o.country_code AND dp.onboarding_status='approved' AND dp.availability_status='available' AND dp.archived_at IS NULL
 AND dv.service_code IN('delivery','moto_taxi','taxi') AND dv.verification_status='approved' AND dv.is_active
 AND CASE WHEN dw.currency_code='USDT' THEN dw.balance_usdt_micro>0 ELSE dw.balance_minor>0 END
 AND dl.recorded_at>=now()-interval '90 seconds' AND dl.recorded_at<=now()+interval '30 seconds'
 AND (dv.service_code='delivery' OR (dv.service_code='moto_taxi' AND m.enabled_service_codes @> ARRAY['moto_taxi']::text[] AND NOT public.ober_has_available_delivery_driver_near(o.country_code,o.pickup_latitude::double precision,o.pickup_longitude::double precision))
 OR (dv.service_code='taxi' AND m.enabled_service_codes @> ARRAY['taxi']::text[] AND NOT public.ober_has_available_delivery_driver_near(o.country_code,o.pickup_latitude::double precision,o.pickup_longitude::double precision)))
 AND 6371.0088*2*asin(sqrt(power(sin(radians(o.pickup_latitude::double precision-dl.latitude)/2),2)+cos(radians(dl.latitude))*cos(radians(o.pickup_latitude::double precision))*power(sin(radians(o.pickup_longitude::double precision-dl.longitude)/2),2)))<=least(100,greatest(1,coalesce(m.driver_dispatch_radius_km,25)))
 AND NOT EXISTS(SELECT 1 FROM public.ride_requests rr WHERE rr.driver_user_id=p_driver_user_id AND rr.status IN('accepted','driver_arriving','in_progress'))
 AND NOT EXISTS(SELECT 1 FROM public.external_delivery_orders eo WHERE eo.assigned_driver_user_id=p_driver_user_id AND eo.status IN('accepted','at_pickup','picked_up','in_transit'))
 ORDER BY CASE WHEN dv.service_code='delivery' THEN 0 ELSE 1 END,dv.created_at DESC LIMIT 1;
 IF vid IS NULL THEN RAISE EXCEPTION 'Driver is not eligible for delivery at this time' USING errcode='42501';END IF;
 UPDATE public.external_delivery_orders SET assigned_driver_user_id=p_driver_user_id,assigned_vehicle_id=vid,status='accepted',accepted_at=now(),updated_at=now() WHERE id=p_order_id;
 INSERT INTO public.external_delivery_events(delivery_order_id,actor_driver_user_id,event_type) VALUES(p_order_id,p_driver_user_id,'driver_accepted');
 RETURN jsonb_build_object('order_id',p_order_id,'status','accepted','vehicle_service_code',vservice);
END $$;

CREATE OR REPLACE FUNCTION public.ober_credit_driver_signup_promotion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,auth AS $$
DECLARE pr public.driver_profiles%rowtype;pm public.driver_signup_promotions%rowtype;cfg public.country_wallet_settings%rowtype;
 ins uuid;usdt bigint;w public.driver_wallets%rowtype;converted bigint;
BEGIN
 IF new.status='approved' AND old.status IS DISTINCT FROM 'approved' THEN
  SELECT * INTO pr FROM public.driver_profiles WHERE user_id=new.user_id;
  IF NOT FOUND OR pr.onboarding_status<>'approved' THEN RETURN new;END IF;
  SELECT * INTO pm FROM public.driver_signup_promotions WHERE country_code=new.country_code AND enabled;
  IF NOT FOUND OR pm.amount_minor<=0 THEN RETURN new;END IF;
  SELECT * INTO cfg FROM public.country_wallet_settings WHERE country_code=new.country_code AND is_enabled;
  IF FOUND THEN
   IF pm.currency_code<>cfg.local_currency_code THEN RAISE EXCEPTION 'Promotion currency does not match market wallet currency';END IF;
   usdt:=greatest(1,ceil((pm.amount_minor::numeric/100)/cfg.usdt_to_local_rate*1000000)::bigint);
   INSERT INTO public.wallet_transactions(driver_user_id,type,amount_minor,currency_code,status,reference,description,amount_usdt_micro,local_amount_minor,local_currency_code,fx_rate_usdt_to_local,wallet_currency_code,local_commission_amount)
   VALUES(new.user_id,'promotion',usdt,'USDT','posted','driver-signup-promotion:'||new.country_code,coalesce(pm.banner_title,'Bono promocional de bienvenida'),usdt,pm.amount_minor,pm.currency_code,cfg.usdt_to_local_rate,'USDT',pm.amount_minor::numeric/100)
   ON CONFLICT(driver_user_id) WHERE type='promotion' DO NOTHING RETURNING id INTO ins;
   IF ins IS NOT NULL THEN
    SELECT * INTO w FROM public.driver_wallets WHERE driver_user_id=new.user_id FOR UPDATE;
    IF NOT FOUND THEN INSERT INTO public.driver_wallets(driver_user_id,currency_code,balance_minor,balance_usdt_micro) VALUES(new.user_id,'USDT',0,usdt);
    ELSIF w.currency_code='USDT' THEN UPDATE public.driver_wallets SET balance_usdt_micro=balance_usdt_micro+usdt,updated_at=now() WHERE driver_user_id=new.user_id;
    ELSE
     converted:=round((w.balance_minor::numeric/100)/cfg.usdt_to_local_rate*1000000)::bigint;
     IF converted<>0 THEN INSERT INTO public.wallet_transactions(driver_user_id,type,amount_minor,currency_code,status,description,amount_usdt_micro,local_amount_minor,local_currency_code,fx_rate_usdt_to_local,wallet_currency_code,local_commission_amount)
      VALUES(new.user_id,'adjustment',abs(converted),'USDT','posted','Conversión única del saldo anterior a USDT',converted,w.balance_minor,w.currency_code,cfg.usdt_to_local_rate,'USDT',w.balance_minor::numeric/100);END IF;
     UPDATE public.driver_wallets SET currency_code='USDT',balance_minor=0,balance_usdt_micro=converted+usdt,updated_at=now() WHERE driver_user_id=new.user_id;
    END IF;
   END IF;
  ELSE
   INSERT INTO public.wallet_transactions(driver_user_id,type,amount_minor,currency_code,status,reference,description)
   VALUES(new.user_id,'promotion',pm.amount_minor,pm.currency_code,'posted','driver-signup-promotion:'||new.country_code,coalesce(pm.banner_title,'Bono promocional de bienvenida'))
   ON CONFLICT(driver_user_id) WHERE type='promotion' DO NOTHING RETURNING id INTO ins;
   IF ins IS NOT NULL THEN
    INSERT INTO public.driver_wallets(driver_user_id,currency_code,balance_minor) VALUES(new.user_id,pm.currency_code,pm.amount_minor)
    ON CONFLICT(driver_user_id) DO UPDATE SET balance_minor=public.driver_wallets.balance_minor+excluded.balance_minor,updated_at=now()
    WHERE public.driver_wallets.currency_code=excluded.currency_code;
    IF NOT FOUND THEN RAISE EXCEPTION 'Wallet currency mismatch; promotion was not credited' USING errcode='22023';END IF;
   END IF;
  END IF;
 END IF;RETURN new;
END $$;