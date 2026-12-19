-- Permit one active fare card per Taxi category while preserving one card per non-Taxi service.
drop index if exists public.fare_rate_cards_market_unique;
create unique index fare_rate_cards_market_unique
on public.fare_rate_cards (
  country_code,
  coalesce(city_id, '00000000-0000-0000-0000-000000000000'::uuid),
  service_code,
  currency_code,
  coalesce(vehicle_category, 'none')
)
where is_active = true;
