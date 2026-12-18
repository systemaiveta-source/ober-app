-- Ober driver referrals: C$100 to the sponsor after the referred driver is fully approved
-- and completes five rides. The ledger reference and referral row make rewards idempotent.
ALTER TABLE public.driver_profiles ADD COLUMN IF NOT EXISTS referral_code text;
ALTER TABLE public.driver_profiles ALTER COLUMN referral_code SET DEFAULT upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
UPDATE public.driver_profiles SET referral_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)) WHERE referral_code IS NULL OR referral_code !~ '^[A-Z0-9]{10}$';
ALTER TABLE public.driver_profiles ALTER COLUMN referral_code SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS driver_profiles_referral_code_uidx ON public.driver_profiles(referral_code);
CREATE OR REPLACE FUNCTION private.ober_keep_driver_referral_code() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN NEW.referral_code := OLD.referral_code;
  ELSIF NEW.referral_code IS NULL OR NEW.referral_code !~ '^[A-Z0-9]{10}$' THEN NEW.referral_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.ober_keep_driver_referral_code() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ober_keep_driver_referral_code ON public.driver_profiles;
CREATE TRIGGER ober_keep_driver_referral_code BEFORE INSERT OR UPDATE ON public.driver_profiles FOR EACH ROW EXECUTE FUNCTION private.ober_keep_driver_referral_code();

CREATE TABLE IF NOT EXISTS public.driver_referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sponsor_user_id uuid NOT NULL REFERENCES public.driver_profiles(user_id) ON DELETE RESTRICT,
  referred_user_id uuid NOT NULL REFERENCES public.driver_profiles(user_id) ON DELETE RESTRICT,
  referral_code text NOT NULL,
  country_code char(2) NOT NULL DEFAULT 'NI' CHECK (country_code = 'NI'),
  completed_trips smallint NOT NULL DEFAULT 0 CHECK (completed_trips BETWEEN 0 AND 5),
  reward_amount_minor bigint NOT NULL DEFAULT 10000 CHECK (reward_amount_minor = 10000),
  currency_code text NOT NULL DEFAULT 'NIO' CHECK (currency_code = 'NIO'),
  reward_status text NOT NULL DEFAULT 'pending' CHECK (reward_status IN ('pending', 'paid')),
  reward_transaction_id uuid REFERENCES public.wallet_transactions(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  rewarded_at timestamptz,
  CONSTRAINT driver_referrals_no_self_referral CHECK (sponsor_user_id <> referred_user_id),
  CONSTRAINT driver_referrals_one_sponsor_per_referred UNIQUE (referred_user_id)
);
CREATE INDEX IF NOT EXISTS driver_referrals_sponsor_created_idx ON public.driver_referrals(sponsor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS driver_referrals_pending_progress_idx ON public.driver_referrals(referred_user_id, completed_trips) WHERE reward_status = 'pending';
ALTER TABLE public.driver_referrals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_referrals FROM anon, authenticated;
GRANT SELECT ON public.driver_referrals TO authenticated;
DROP POLICY IF EXISTS "sponsors and admins read driver referrals" ON public.driver_referrals;
CREATE POLICY "sponsors and admins read driver referrals" ON public.driver_referrals FOR SELECT TO authenticated USING (sponsor_user_id = (SELECT auth.uid()) OR public.ober_is_admin());

ALTER TABLE public.wallet_transactions DROP CONSTRAINT IF EXISTS wallet_transactions_type_check;
ALTER TABLE public.wallet_transactions ADD CONSTRAINT wallet_transactions_type_check CHECK (type IN ('topup', 'commission', 'adjustment', 'refund', 'promotion', 'referral_bonus'));
CREATE UNIQUE INDEX IF NOT EXISTS wallet_transactions_one_referral_bonus_per_referred_driver ON public.wallet_transactions(reference) WHERE type = 'referral_bonus' AND reference IS NOT NULL;

CREATE TABLE IF NOT EXISTS private.ober_driver_referral_signup_codes (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  referral_code text NOT NULL CHECK (referral_code ~ '^[A-Z0-9]{10}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON private.ober_driver_referral_signup_codes FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.ober_capture_driver_referral_signup() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_code text;
BEGIN
  v_code := upper(trim(coalesce(NEW.raw_user_meta_data ->> 'referral_code', '')));
  IF v_code ~ '^[A-Z0-9]{10}$' THEN
    INSERT INTO private.ober_driver_referral_signup_codes(user_id, referral_code) VALUES (NEW.id, v_code) ON CONFLICT (user_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.ober_capture_driver_referral_signup() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS ober_capture_driver_referral_signup ON auth.users;
CREATE TRIGGER ober_capture_driver_referral_signup AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION private.ober_capture_driver_referral_signup();

CREATE OR REPLACE FUNCTION private.ober_driver_is_fully_approved(p_driver_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.driver_profiles dp
    WHERE dp.user_id = p_driver_user_id AND dp.country_code = 'NI' AND dp.onboarding_status = 'approved' AND dp.archived_at IS NULL
      AND (SELECT da.status FROM public.driver_applications da WHERE da.user_id = p_driver_user_id ORDER BY da.submitted_at DESC, da.id DESC LIMIT 1) = 'approved'
      AND (SELECT count(*) = 12 FROM (
        SELECT DISTINCT ON (dd.document_type) dd.document_type, dd.status, dd.expires_at
        FROM public.driver_documents dd
        WHERE dd.driver_user_id = p_driver_user_id AND dd.document_type = ANY (ARRAY[
          'identity_front', 'identity_back', 'driver_license', 'vehicle_registration', 'vehicle_insurance', 'vehicle_inspection',
          'vehicle_front', 'vehicle_back', 'vehicle_side', 'vehicle_interior', 'driver_profile_photo', 'driver_cover_photo'
        ]::text[])
        ORDER BY dd.document_type, dd.created_at DESC, dd.id DESC
      ) latest_documents WHERE latest_documents.status = 'approved' AND (latest_documents.expires_at IS NULL OR latest_documents.expires_at >= CURRENT_DATE))
      AND EXISTS (SELECT 1 FROM public.driver_vehicles dv WHERE dv.driver_user_id = p_driver_user_id AND dv.verification_status = 'approved' AND dv.is_active = true)
  );
$$;
REVOKE ALL ON FUNCTION private.ober_driver_is_fully_approved(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ober_register_driver_referral()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_user_id uuid := auth.uid(); v_code text; v_country char(2); v_sponsor_user_id uuid; v_referral_id uuid;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required' USING errcode = '28000'; END IF;
  SELECT signup.referral_code INTO v_code FROM private.ober_driver_referral_signup_codes signup WHERE signup.user_id = v_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('registered', false, 'reason', 'no_signup_referral'); END IF;
  SELECT dp.country_code INTO v_country FROM public.driver_profiles dp WHERE dp.user_id = v_user_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('registered', false, 'reason', 'driver_profile_pending'); END IF;
  IF v_country <> 'NI' THEN DELETE FROM private.ober_driver_referral_signup_codes WHERE user_id = v_user_id; RETURN jsonb_build_object('registered', false, 'reason', 'nicaragua_only'); END IF;
  SELECT dp.user_id INTO v_sponsor_user_id FROM public.driver_profiles dp WHERE dp.referral_code = v_code AND dp.country_code = 'NI';
  IF v_sponsor_user_id IS NULL OR v_sponsor_user_id = v_user_id OR NOT private.ober_driver_is_fully_approved(v_sponsor_user_id) THEN
    DELETE FROM private.ober_driver_referral_signup_codes WHERE user_id = v_user_id;
    RETURN jsonb_build_object('registered', false, 'reason', 'invalid_or_ineligible_sponsor');
  END IF;
  INSERT INTO public.driver_referrals(sponsor_user_id, referred_user_id, referral_code, country_code) VALUES (v_sponsor_user_id, v_user_id, v_code, 'NI')
  ON CONFLICT (referred_user_id) DO NOTHING RETURNING id INTO v_referral_id;
  DELETE FROM private.ober_driver_referral_signup_codes WHERE user_id = v_user_id;
  RETURN jsonb_build_object('registered', v_referral_id IS NOT NULL, 'already_attributed', v_referral_id IS NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.ober_register_driver_referral() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ober_register_driver_referral() TO authenticated;

CREATE OR REPLACE FUNCTION private.ober_credit_driver_referral_bonus()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_referral public.driver_referrals%rowtype; v_wallet public.driver_wallets%rowtype; v_transaction_id uuid; v_reference text; v_fx_rate numeric; v_usdt_micro bigint;
BEGIN
  IF NEW.status IS DISTINCT FROM 'completed' OR OLD.status = 'completed' OR NEW.driver_user_id IS NULL OR NEW.country_code <> 'NI' THEN RETURN NEW; END IF;
  SELECT * INTO v_referral FROM public.driver_referrals dr WHERE dr.referred_user_id = NEW.driver_user_id AND dr.reward_status = 'pending' FOR UPDATE;
  IF NOT FOUND OR NOT private.ober_driver_is_fully_approved(NEW.driver_user_id) THEN RETURN NEW; END IF;
  IF v_referral.completed_trips < 5 THEN
    UPDATE public.driver_referrals SET completed_trips = LEAST(completed_trips + 1, 5) WHERE id = v_referral.id RETURNING * INTO v_referral;
  END IF;
  IF v_referral.completed_trips < 5 THEN RETURN NEW; END IF;
  v_reference := 'driver-referral:' || v_referral.referred_user_id::text;
  INSERT INTO public.driver_wallets(driver_user_id, currency_code, balance_minor) VALUES (v_referral.sponsor_user_id, 'NIO', 0) ON CONFLICT (driver_user_id) DO NOTHING;
  SELECT * INTO v_wallet FROM public.driver_wallets WHERE driver_user_id = v_referral.sponsor_user_id FOR UPDATE;
  BEGIN
    IF v_wallet.currency_code = 'NIO' THEN
      INSERT INTO public.wallet_transactions(driver_user_id,type,amount_minor,currency_code,status,reference,description,local_amount_minor,local_currency_code,wallet_currency_code)
      VALUES(v_referral.sponsor_user_id,'referral_bonus',10000,'NIO','posted',v_reference,'Bono de referido: el conductor completó sus primeros cinco viajes',10000,'NIO','NIO')
      ON CONFLICT (reference) WHERE type='referral_bonus' AND reference IS NOT NULL DO NOTHING RETURNING id INTO v_transaction_id;
      IF v_transaction_id IS NOT NULL THEN UPDATE public.driver_wallets SET balance_minor=balance_minor+10000,updated_at=now() WHERE driver_user_id=v_referral.sponsor_user_id; END IF;
    ELSIF v_wallet.currency_code = 'USDT' THEN
      SELECT settings.usdt_to_local_rate INTO v_fx_rate FROM public.country_wallet_settings settings WHERE settings.country_code='NI' AND settings.is_enabled=true;
      IF v_fx_rate IS NULL OR v_fx_rate <= 0 THEN RAISE EXCEPTION 'No hay un tipo de cambio válido para acreditar el bono en USDT'; END IF;
      v_usdt_micro := GREATEST(1, CEIL((100::numeric / v_fx_rate) * 1000000)::bigint);
      INSERT INTO public.wallet_transactions(driver_user_id,type,amount_minor,currency_code,status,reference,description,amount_usdt_micro,local_amount_minor,local_currency_code,fx_rate_usdt_to_local,wallet_currency_code,local_commission_amount)
      VALUES(v_referral.sponsor_user_id,'referral_bonus',v_usdt_micro,'USDT','posted',v_reference,'Bono de referido equivalente a C$100: cinco viajes completados',v_usdt_micro,10000,'NIO',v_fx_rate,'USDT',100)
      ON CONFLICT (reference) WHERE type='referral_bonus' AND reference IS NOT NULL DO NOTHING RETURNING id INTO v_transaction_id;
      IF v_transaction_id IS NOT NULL THEN UPDATE public.driver_wallets SET balance_usdt_micro=balance_usdt_micro+v_usdt_micro,updated_at=now() WHERE driver_user_id=v_referral.sponsor_user_id; END IF;
    ELSE
      RAISE EXCEPTION 'La moneda de la billetera del patrocinador no admite este bono';
    END IF;
    IF v_transaction_id IS NULL THEN SELECT wt.id INTO v_transaction_id FROM public.wallet_transactions wt WHERE wt.type='referral_bonus' AND wt.reference=v_reference; END IF;
    IF v_transaction_id IS NOT NULL THEN
      UPDATE public.driver_referrals SET reward_status='paid',reward_transaction_id=v_transaction_id,rewarded_at=COALESCE(rewarded_at,now()) WHERE id=v_referral.id;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Ober referral reward remains pending for referral %: %', v_referral.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.ober_credit_driver_referral_bonus() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS ober_credit_driver_referral_bonus ON public.ride_requests;
CREATE TRIGGER ober_credit_driver_referral_bonus AFTER UPDATE OF status ON public.ride_requests
FOR EACH ROW WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed')
EXECUTE FUNCTION private.ober_credit_driver_referral_bonus();
