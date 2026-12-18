-- Keep the driver signup promotion in the country's local wallet.
-- The USDT wallet remains independent and is never used to convert this bonus.

CREATE OR REPLACE FUNCTION public.ober_credit_driver_signup_promotion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_profile public.driver_profiles%rowtype;
  v_promo public.driver_signup_promotions%rowtype;
  v_wallet_config public.country_wallet_settings%rowtype;
  v_inserted uuid;
BEGIN
  IF new.status = 'approved' AND old.status IS DISTINCT FROM 'approved' THEN
    SELECT * INTO v_profile
    FROM public.driver_profiles
    WHERE user_id = new.user_id;

    IF NOT FOUND OR v_profile.onboarding_status <> 'approved' THEN
      RETURN new;
    END IF;

    SELECT * INTO v_promo
    FROM public.driver_signup_promotions
    WHERE country_code = new.country_code
      AND enabled = true;

    IF NOT FOUND OR v_promo.amount_minor <= 0 THEN
      RETURN new;
    END IF;

    -- Nicaragua's advertised C$300 promotion must always be denominated in NIO.
    IF new.country_code = 'NI' AND v_promo.currency_code <> 'NIO' THEN
      RAISE EXCEPTION 'La promoción de Nicaragua debe acreditarse en NIO.'
        USING errcode = '22023';
    END IF;

    SELECT * INTO v_wallet_config
    FROM public.country_wallet_settings
    WHERE country_code = new.country_code
      AND is_enabled = true;

    IF FOUND AND v_promo.currency_code <> v_wallet_config.local_currency_code THEN
      RAISE EXCEPTION 'La moneda de la promoción no coincide con la billetera local del país.'
        USING errcode = '22023';
    END IF;

    -- A unique promotion ledger entry makes approval/retries idempotent.
    INSERT INTO public.wallet_transactions(
      driver_user_id, type, amount_minor, currency_code, status,
      reference, description, local_amount_minor, local_currency_code,
      wallet_currency_code
    )
    VALUES (
      new.user_id, 'promotion', v_promo.amount_minor, v_promo.currency_code,
      'posted', 'driver-signup-promotion:' || new.country_code,
      coalesce(v_promo.banner_title, 'Bono promocional de bienvenida'),
      v_promo.amount_minor, v_promo.currency_code, v_promo.currency_code
    )
    ON CONFLICT (driver_user_id) WHERE type = 'promotion'
    DO NOTHING
    RETURNING id INTO v_inserted;

    IF v_inserted IS NOT NULL THEN
      -- balance_minor is the local-currency wallet; do not change or convert
      -- balance_usdt_micro, even when the driver already has a USDT balance.
      INSERT INTO public.driver_wallets(
        driver_user_id, currency_code, balance_minor, balance_usdt_micro
      )
      VALUES (
        new.user_id, v_promo.currency_code, v_promo.amount_minor, 0
      )
      ON CONFLICT (driver_user_id) DO UPDATE
      SET balance_minor = public.driver_wallets.balance_minor + excluded.balance_minor,
          updated_at = now();
    END IF;
  END IF;

  RETURN new;
END;
$$;
