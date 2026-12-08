-- Internal trigger functions are not public RPC endpoints.
-- Their existing triggers continue to invoke them; clients must not call them directly.
revoke all on function public.create_ober_profile_defaults() from public, anon, authenticated;
revoke all on function public.set_driver_market_currency_defaults() from public, anon, authenticated;
