-- Seed Nicaragua's first live market and editable starter fare cards.
-- Amounts are NIO whole córdobas (currency exponent 0).
-- Initial moto benchmarks use publicly reported Managua examples; all values remain admin-editable.

insert into public.currencies (code, name, symbol, minor_unit, is_enabled)
values ('NIO', 'Nicaraguan Córdoba', 'C$', 0, true)
on conflict (code) do update set
  name = excluded.name, symbol = excluded.symbol, minor_unit = excluded.minor_unit, is_enabled = true;

insert into public.countries
  (code, iso3, name, default_currency_code, default_locale, default_timezone, phone_calling_code, is_enabled)
values
  ('NI', 'NIC', 'Nicaragua', 'NIO', 'es-NI', 'America/Managua', '+505', true)
on conflict (code) do update set
  name = excluded.name, default_currency_code = excluded.default_currency_code,
  default_locale = excluded.default_locale, default_timezone = excluded.default_timezone,
  phone_calling_code = excluded.phone_calling_code, is_enabled = true;

insert into public.cities (country_code, name, timezone, currency_code, is_enabled)
values ('NI', 'Managua', 'America/Managua', 'NIO', true)
on conflict (country_code, name) do update set
  timezone = excluded.timezone, currency_code = excluded.currency_code, is_enabled = true;

insert into public.fare_rate_cards
  (country_code, city_id, service_code, currency_code, currency_exponent,
   base_fare_minor, booking_fee_minor, per_kilometer_minor, per_minute_minor,
   minimum_fare_minor, rounding_increment_minor, surge_multiplier, is_active)
select 'NI', c.id, v.service_code, 'NIO', 0,
       v.base_fare, 0, v.per_km, v.per_minute, v.minimum_fare, 5, 1.000, true
from public.cities c
cross join (values
  ('moto_taxi', 50::bigint, 10::bigint, 0::bigint, 80::bigint),
  ('taxi',     70::bigint, 15::bigint, 1::bigint, 100::bigint)
) as v(service_code, base_fare, per_km, per_minute, minimum_fare)
where c.country_code = 'NI' and c.name = 'Managua'
and not exists (
  select 1 from public.fare_rate_cards f
  where f.country_code = 'NI' and f.city_id = c.id
    and f.service_code = v.service_code and f.currency_code = 'NIO'
    and f.is_active = true
);

