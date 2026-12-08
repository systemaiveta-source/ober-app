-- Fare rate cards contain confidential commercial pricing rules.
-- Customer fare estimates are returned only by the authenticated quote Edge Function.
DROP POLICY IF EXISTS "customers read active market rate cards" ON public.fare_rate_cards;
REVOKE SELECT ON TABLE public.fare_rate_cards FROM anon, authenticated;
