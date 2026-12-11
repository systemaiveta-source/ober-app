ALTER TABLE public.currencies DROP CONSTRAINT IF EXISTS currencies_code_check;
ALTER TABLE public.currencies ADD CONSTRAINT currencies_code_check CHECK(code ~ '^[A-Z]{3}$' OR code='USDT');
INSERT INTO public.currencies(code,name,symbol,minor_unit,is_enabled) VALUES('USDT','Tether USD','USDT',6,true)
ON CONFLICT(code) DO UPDATE SET minor_unit=6,is_enabled=true;
CREATE TABLE IF NOT EXISTS public.country_wallet_settings(
 country_code char(2) PRIMARY KEY REFERENCES public.countries(code) ON DELETE CASCADE,
 wallet_currency_code text NOT NULL DEFAULT 'USDT' REFERENCES public.currencies(code),
 local_currency_code text NOT NULL REFERENCES public.currencies(code),
 usdt_to_local_rate numeric(20,10) NOT NULL CHECK(usdt_to_local_rate>0),
 rate_source text NOT NULL DEFAULT 'manual' CHECK(rate_source IN('manual','external')),
 minimum_topup_usdt numeric(20,6) NOT NULL DEFAULT 1 CHECK(minimum_topup_usdt>0),
 accepted_networks text[] NOT NULL DEFAULT ARRAY['TRC20']::text[],
 is_enabled boolean NOT NULL DEFAULT false,
 updated_by uuid REFERENCES auth.users(id),updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(wallet_currency_code='USDT'),CHECK(cardinality(accepted_networks)>0)
);
ALTER TABLE public.country_wallet_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.country_wallet_settings FROM anon,authenticated;
ALTER TABLE public.driver_wallets ADD COLUMN IF NOT EXISTS balance_usdt_micro bigint NOT NULL DEFAULT 0;
ALTER TABLE public.wallet_transactions ADD COLUMN IF NOT EXISTS amount_usdt_micro bigint,
 ADD COLUMN IF NOT EXISTS local_amount_minor bigint, ADD COLUMN IF NOT EXISTS local_currency_code text REFERENCES public.currencies(code),
 ADD COLUMN IF NOT EXISTS fx_rate_usdt_to_local numeric(20,10), ADD COLUMN IF NOT EXISTS commission_bps_snapshot integer,
 ADD COLUMN IF NOT EXISTS wallet_currency_code text;
ALTER TABLE public.wallet_topup_requests ADD COLUMN IF NOT EXISTS amount_usdt_micro bigint,
 ADD COLUMN IF NOT EXISTS fx_rate_usdt_to_local numeric(20,10), ADD COLUMN IF NOT EXISTS local_currency_code text,
 ADD COLUMN IF NOT EXISTS network_code text;
CREATE INDEX IF NOT EXISTS wallet_transactions_driver_usdt_idx ON public.wallet_transactions(driver_user_id,created_at DESC) WHERE amount_usdt_micro IS NOT NULL;