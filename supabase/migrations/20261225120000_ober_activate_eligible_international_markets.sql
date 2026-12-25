-- Activate international markets only when the complete operational foundation exists.
-- Nicaragua and existing market settings are intentionally left untouched.
insert into public.market_settings (
  country_code, is_enabled, enabled_service_codes, default_currency_code,
  settlement_currency_code, accepted_driver_currency_codes, default_locale,
  driver_dispatch_radius_km, updated_at
)
select
  c.code,
  true,
  array['taxi','moto_taxi','delivery','package']::text[],
  c.default_currency_code,
  c.default_currency_code,
  array[c.default_currency_code]::text[],
  coalesce(c.default_locale, 'es'),
  25,
  now()
from public.countries c
where c.is_enabled = true
  and c.code <> 'NI'
  and not exists (
    select 1 from public.market_settings m where m.country_code = c.code
  )
  and exists (
    select 1 from public.country_wallet_settings w
    where w.country_code = c.code
      and w.is_enabled = true
      and w.wallet_currency_code = 'USDT'
  )
  and exists (
    select 1 from public.platform_payment_methods p
    where p.country_code = c.code
      and p.is_active = true
      and p.payment_type = 'crypto'
      and p.currency_code = 'USDT'
  )
  and (
    select count(distinct f.service_code)
    from public.fare_rate_cards f
    where f.country_code = c.code
      and f.city_id is null
      and f.currency_code = c.default_currency_code
      and f.is_active = true
      and f.service_code in ('taxi','moto_taxi','delivery','package')
  ) = 4
  and (
    select count(distinct pc.service_code)
    from public.platform_commissions pc
    where pc.country_code = c.code
      and pc.is_active = true
      and pc.service_code in ('taxi','moto_taxi','delivery','package')
  ) = 4
on conflict (country_code) do nothing;
