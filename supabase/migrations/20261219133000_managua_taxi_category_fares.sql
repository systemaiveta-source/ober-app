-- Managua Taxi category starter prices benchmarked against publicly reported local app fares.
-- Córdobas use exponent 0. Preserve existing Economico card and all non-Taxi services.
with managua as (
  select id from public.cities where country_code='NI' and lower(name)='managua' limit 1
), category_rates(vehicle_category,base_fare,per_km,per_minute,minimum_fare) as (
  values
    ('estandar',80::bigint,17::bigint,1::bigint,120::bigint),
    ('comfort',95::bigint,19::bigint,2::bigint,150::bigint),
    ('xl',110::bigint,22::bigint,2::bigint,180::bigint),
    ('premium',130::bigint,25::bigint,3::bigint,220::bigint)
)
insert into public.fare_rate_cards (
  country_code,city_id,service_code,vehicle_category,currency_code,currency_exponent,
  base_fare_minor,booking_fee_minor,per_kilometer_minor,per_minute_minor,
  minimum_fare_minor,rounding_increment_minor,surge_multiplier,is_active
)
select 'NI',m.id,'taxi',r.vehicle_category,'NIO',0,
       r.base_fare,0,r.per_km,r.per_minute,r.minimum_fare,5,1.000,true
from managua m cross join category_rates r
where not exists (
  select 1 from public.fare_rate_cards f
  where f.country_code='NI' and f.city_id=m.id and f.service_code='taxi'
    and f.currency_code='NIO' and f.vehicle_category=r.vehicle_category and f.is_active=true
);

-- Set category-level commission rows to the existing Nicaragua Taxi default (10%).
-- Admins can subsequently change each class independently in the country pricing panel.
insert into public.taxi_category_commissions
  (country_code,vehicle_category,commission_bps,minimum_commission_minor,is_active)
values
  ('NI','economico',1000,0,true),
  ('NI','estandar',1000,0,true),
  ('NI','comfort',1000,0,true),
  ('NI','xl',1000,0,true),
  ('NI','premium',1000,0,true)
on conflict (country_code,vehicle_category) do nothing;
