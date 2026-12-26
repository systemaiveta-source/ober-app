-- Add Standard, Comfort, XL and Premium taxi fare cards for every
-- country that has an active global Economico taxi card.
-- Existing category cards (especially Nicaragua) are intentionally preserved.
-- Price ladder is calibrated to the existing Nicaragua category ratios:
-- Standard 1.14x base / 1.20x minimum; Comfort 1.36x / 1.50x;
-- XL 1.57x / 1.80x; Premium 1.86x / 2.20x.
-- Booking fee and per-kilometer rate remain at the market's Economico level;
-- per-minute rates follow the Nicaragua category relationship.

WITH category_rules(vehicle_category, base_factor, km_factor, minute_factor, minimum_factor) AS (
  VALUES
    ('estandar'::text, 1.142857::numeric, 1.0::numeric, 1.0::numeric, 1.2::numeric),
    ('comfort'::text,  1.357143::numeric, 1.0::numeric, 2.0::numeric, 1.5::numeric),
    ('xl'::text,       1.571429::numeric, 1.0::numeric, 2.0::numeric, 1.8::numeric),
    ('premium'::text,  1.857143::numeric, 1.0::numeric, 3.0::numeric, 2.2::numeric)
),
economico AS (
  SELECT *
  FROM public.fare_rate_cards
  WHERE service_code = 'taxi'
    AND vehicle_category = 'economico'
    AND city_id IS NULL
    AND is_active = true
),
missing_categories AS (
  SELECT
    e.country_code,
    e.city_id,
    e.service_code,
    e.currency_code,
    e.currency_exponent,
    r.vehicle_category,
    e.base_fare_minor,
    e.booking_fee_minor,
    e.per_kilometer_minor,
    e.per_minute_minor,
    e.minimum_fare_minor,
    e.rounding_increment_minor,
    e.surge_multiplier,
    e.effective_from
  FROM economico e
  CROSS JOIN category_rules r
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.fare_rate_cards existing
    WHERE existing.country_code = e.country_code
      AND existing.city_id IS NULL
      AND existing.service_code = e.service_code
      AND existing.currency_code = e.currency_code
      AND existing.vehicle_category = r.vehicle_category
      AND existing.is_active = true
  )
)
INSERT INTO public.fare_rate_cards (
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
  effective_from,
  vehicle_category
)
SELECT
  m.country_code,
  m.city_id,
  m.service_code,
  m.currency_code,
  m.currency_exponent,
  GREATEST(m.rounding_increment_minor,
    round((m.base_fare_minor * r.base_factor) / m.rounding_increment_minor)::bigint * m.rounding_increment_minor),
  m.booking_fee_minor,
  GREATEST(m.rounding_increment_minor,
    round((m.per_kilometer_minor * r.km_factor) / m.rounding_increment_minor)::bigint * m.rounding_increment_minor),
  GREATEST(m.rounding_increment_minor,
    round((m.per_minute_minor * r.minute_factor) / m.rounding_increment_minor)::bigint * m.rounding_increment_minor),
  GREATEST(m.rounding_increment_minor,
    round((m.minimum_fare_minor * r.minimum_factor) / m.rounding_increment_minor)::bigint * m.rounding_increment_minor),
  m.rounding_increment_minor,
  m.surge_multiplier,
  true,
  m.effective_from,
  m.vehicle_category
FROM missing_categories m
JOIN category_rules r USING (vehicle_category);
