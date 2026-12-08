-- OBER global country-level starter fares for all four services.
-- Editable reference estimates, NOT official Uber prices. Uber's fares vary by city,
-- vehicle class, demand and local regulation. City-specific cards override these defaults.
with fx(currency_code, units_per_usd) as (
  values
    ('AED',3.6725::numeric),('ARS',1621.5),('AUD',1.5207),('BOB',12.0237),
    ('BRL',5.6841),('BZD',2.0109),('CAD',1.4255),('CHF',0.8536),
    ('CLP',1028.5),('CNY',6.7852),('COP',3778.6),('CRC',443.0),
    ('DOP',61.3),('EUR',0.8546),('GBP',0.7402),('GTQ',7.65),
    ('HNL',26.94),('INR',95.77),('JMD',158.0),('JPY',157.95),
    ('KRW',1470.0),('MXN',17.2),('NIO',36.6243),('NZD',1.6864),
    ('PEN',3.4259),('PHP',61.526),('PYG',6350.0),('SGD',1.2734),
    ('TTD',6.78),('USD',1.0),('UYU',40.944),('VES',936.96),('ZAR',16.4069)
),
markets as (
  select c.code country_code, c.default_currency_code currency_code,
         cu.minor_unit currency_exponent, coalesce(f.units_per_usd,1)::numeric fx_rate,
         case
           when c.code in ('IN','NI','PH','PY','BO','HN','GT','SV','BZ','VE','JM') then 'low'
           when c.code in ('AR','BR','CL','CO','CR','DO','EC','MX','PA','PE','TT','UY','ZA','CN') then 'mid'
           else 'high'
         end tier
  from public.countries c
  join public.currencies cu on cu.code=c.default_currency_code and cu.is_enabled
  left join fx f on f.currency_code=c.default_currency_code
  where c.is_enabled=true
),
service_rates as (
  select m.*, v.service_code,
    case
      when m.country_code='NI' and v.service_code='taxi' then 1.912
      when m.country_code='NI' and v.service_code='moto_taxi' then 1.366
      when m.country_code='NI' and v.service_code='delivery' then 1.092
      when m.country_code='NI' and v.service_code='package' then 1.366
      when m.tier='low' then case v.service_code when 'taxi' then 0.65 when 'moto_taxi' then 0.40 when 'delivery' then 0.55 else 0.75 end
      when m.tier='mid' then case v.service_code when 'taxi' then 1.20 when 'moto_taxi' then 0.80 when 'delivery' then 0.95 else 1.25 end
      when v.service_code='taxi' then 2.50
      when v.service_code='moto_taxi' then 1.60
      when v.service_code='delivery' then 1.90 else 2.50
    end base_usd,
    case when m.country_code='NI' then 0
      when m.tier='low' then case v.service_code when 'taxi' then 0.10 when 'moto_taxi' then 0.05 else 0.10 end
      when m.tier='mid' then case v.service_code when 'taxi' then 0.15 when 'moto_taxi' then 0.10 else 0.15 end
      else case v.service_code when 'taxi' then 0.50 when 'moto_taxi' then 0.25 else 0.35 end
    end booking_usd,
    case
      when m.country_code='NI' and v.service_code='taxi' then 0.410
      when m.country_code='NI' and v.service_code='moto_taxi' then 0.273
      when m.country_code='NI' and v.service_code='delivery' then 0.273
      when m.country_code='NI' and v.service_code='package' then 0.328
      when m.tier='low' then case v.service_code when 'taxi' then 0.28 when 'moto_taxi' then 0.18 when 'delivery' then 0.24 else 0.32 end
      when m.tier='mid' then case v.service_code when 'taxi' then 0.55 when 'moto_taxi' then 0.32 when 'delivery' then 0.42 else 0.55 end
      else case v.service_code when 'taxi' then 1.20 when 'moto_taxi' then 0.70 when 'delivery' then 0.85 else 1.00 end
    end km_usd,
    case
      when m.country_code='NI' and v.service_code='taxi' then 0.0273
      when m.country_code='NI' and v.service_code='moto_taxi' then 0
      when m.country_code='NI' then 0.014
      when m.tier='low' then case v.service_code when 'taxi' then 0.035 when 'moto_taxi' then 0.020 else 0.030 end
      when m.tier='mid' then case v.service_code when 'taxi' then 0.080 when 'moto_taxi' then 0.040 else 0.050 end
      else case v.service_code when 'taxi' then 0.220 when 'moto_taxi' then 0.120 else 0.140 end
    end minute_usd,
    case
      when m.country_code='NI' and v.service_code='taxi' then 2.732
      when m.country_code='NI' and v.service_code='moto_taxi' then 2.186
      when m.country_code='NI' and v.service_code='delivery' then 1.639
      when m.country_code='NI' and v.service_code='package' then 2.186
      when m.tier='low' then case v.service_code when 'taxi' then 0.90 when 'moto_taxi' then 0.55 when 'delivery' then 0.75 else 1.00 end
      when m.tier='mid' then case v.service_code when 'taxi' then 1.75 when 'moto_taxi' then 1.10 when 'delivery' then 1.35 else 1.80 end
      else case v.service_code when 'taxi' then 4.00 when 'moto_taxi' then 2.80 when 'delivery' then 3.20 else 4.00 end
    end minimum_usd
  from markets m
  cross join (values ('taxi'::text),('moto_taxi'),('delivery'),('package')) v(service_code)
)
insert into public.fare_rate_cards (
  country_code,city_id,service_code,currency_code,currency_exponent,
  base_fare_minor,booking_fee_minor,per_kilometer_minor,per_minute_minor,
  minimum_fare_minor,rounding_increment_minor,surge_multiplier,is_active,
  effective_from,created_at,updated_at
)
select r.country_code,null,r.service_code,r.currency_code,r.currency_exponent,
  greatest(0,round((r.base_usd*r.fx_rate*power(10::numeric,r.currency_exponent))/5)*5)::bigint,
  greatest(0,round((r.booking_usd*r.fx_rate*power(10::numeric,r.currency_exponent))/5)*5)::bigint,
  greatest(0,round((r.km_usd*r.fx_rate*power(10::numeric,r.currency_exponent))/5)*5)::bigint,
  greatest(0,round((r.minute_usd*r.fx_rate*power(10::numeric,r.currency_exponent))/5)*5)::bigint,
  greatest(0,round((r.minimum_usd*r.fx_rate*power(10::numeric,r.currency_exponent))/5)*5)::bigint,
  5,1.000,true,now(),now(),now()
from service_rates r
where not exists (
  select 1 from public.fare_rate_cards f
  where f.country_code=r.country_code and f.city_id is null
    and f.service_code=r.service_code and f.currency_code=r.currency_code and f.is_active=true
);
