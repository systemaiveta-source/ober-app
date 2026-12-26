-- Add taxi service classes for every currently configured country market.
-- Pricing ladder is calibrated to Ober's existing Nicaragua taxi tiers.
-- Existing economy cards and all pre-existing national/city overrides are preserved.
-- This is a starter pricing model; market admins can refine rates per country/city.
with tier_factors(vehicle_category, base_factor, kilometer_factor, minute_factor, minimum_factor) as (
  values
    ('estandar'::text, 8::numeric / 7, 1.00::numeric, 1.00::numeric, 1.20::numeric),
    ('comfort'::text, 19::numeric / 14, 1.15::numeric, 2.00::numeric, 1.50::numeric),
    ('xl'::text, 11::numeric / 7, 1.45::numeric, 2.00::numeric, 1.80::numeric),
    ('premium'::text, 13::numeric / 7, 1.65::numeric, 3.00::numeric, 2.20::numeric)
),
economy as (
  select
    country_code,
    currency_code,
    currency_exponent,
    base_fare_minor,
    booking_fee_minor,
    per_kilometer_minor,
    per_minute_minor,
    minimum_fare_minor,
    rounding_increment_minor,
    surge_multiplier
  from public.fare_rate_cards
  where service_code = 'taxi'
    and vehicle_category = 'economico'
    and city_id is null
    and is_active = true
),
missing as (
  select
    e.*,
    t.vehicle_category,
    t.base_factor,
    t.kilometer_factor,
    t.minute_factor,
    t.minimum_factor
  from economy e
  cross join tier_factors t
  where not exists (
    select 1
    from public.fare_rate_cards existing
    where existing.country_code = e.country_code
      and existing.city_id is null
      and existing.service_code = 'taxi'
      and existing.currency_code = e.currency_code
      and existing.vehicle_category = t.vehicle_category
      and existing.is_active = true
  )
)
insert into public.fare_rate_cards (
  country_code,
  city_id,
  service_code,
  currency_code,
  currency_exponent,
  base_fare_minor,
  booking_fee_minor,
  per_kilometer_minor,
  per_minute_minor,
  minimum_fare_minor,
  rounding_increment_minor,
  surge_multiplier,
  is_active,
  vehicle_category
)
select
  country_code,
  null,
  'taxi',
  currency_code,
  currency_exponent,
  greatest(
    rounding_increment_minor,
    round((base_fare_minor::numeric * base_factor) / greatest(rounding_increment_minor, 1))::bigint
      * greatest(rounding_increment_minor, 1)
  ),
  booking_fee_minor,
  greatest(
    rounding_increment_minor,
    round((per_kilometer_minor::numeric * kilometer_factor) / greatest(rounding_increment_minor, 1))::bigint
      * greatest(rounding_increment_minor, 1)
  ),
  greatest(
    rounding_increment_minor,
    round((per_minute_minor::numeric * minute_factor) / greatest(rounding_increment_minor, 1))::bigint
      * greatest(rounding_increment_minor, 1)
  ),
  greatest(
    rounding_increment_minor,
    round((minimum_fare_minor::numeric * minimum_factor) / greatest(rounding_increment_minor, 1))::bigint
      * greatest(rounding_increment_minor, 1)
  ),
  rounding_increment_minor,
  surge_multiplier,
  true,
  vehicle_category
from missing;
