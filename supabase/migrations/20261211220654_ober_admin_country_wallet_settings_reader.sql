CREATE OR REPLACE FUNCTION public.ober_admin_get_country_wallet_settings(p_country_code text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,auth AS $$
DECLARE v public.country_wallet_settings%rowtype;v_local text;
BEGIN
 IF NOT public.ober_is_admin() THEN RAISE EXCEPTION 'Not authorized' USING errcode='42501';END IF;
 SELECT * INTO v FROM public.country_wallet_settings WHERE country_code=upper(trim(p_country_code));
 IF NOT FOUND THEN
  SELECT default_currency_code INTO v_local FROM public.countries WHERE code=upper(trim(p_country_code));
  RETURN jsonb_build_object('enabled',false,'country_code',upper(trim(p_country_code)),'wallet_currency_code','USDT','local_currency_code',v_local,'usdt_to_local_rate',null,'minimum_topup_usdt',1,'accepted_networks',ARRAY['TRC20']::text[],'rate_source','manual');
 END IF;
 RETURN to_jsonb(v);
END $$;
REVOKE ALL ON FUNCTION public.ober_admin_get_country_wallet_settings(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ober_admin_get_country_wallet_settings(text) TO authenticated;