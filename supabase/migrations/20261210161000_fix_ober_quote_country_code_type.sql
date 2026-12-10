-- Country calling codes are two or more characters (for example +505),
-- while country ISO codes such as NI are two characters. The previous
-- "character" argument silently truncated NI to N and prevented tariff lookup.
drop function if exists public.ober_quote_external_delivery(character, uuid, text, double precision, double precision, double precision, double precision);

create function public.ober_quote_external_delivery(
  p_country_code text,
  p_city_id uuid,
  p_currency_code text,
  p_pickup_latitude double precision,
  p_pickup_longitude double precision,
  p_delivery_latitude double precision,
  p_delivery_longitude double precision
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_rule public.external_delivery_pricing_rules%rowtype;
  v_distance_m integer;
  v_raw bigint;
  v_total bigint;
  v_driver bigint;
  v_platform bigint;
  v_extra_m integer;
begin
  if p_country_code is null or p_currency_code is null
     or p_pickup_latitude is null or p_pickup_longitude is null
     or p_delivery_latitude is null or p_delivery_longitude is null
     or p_pickup_latitude not between -90 and 90
     or p_delivery_latitude not between -90 and 90
     or p_pickup_longitude not between -180 and 180
     or p_delivery_longitude not between -180 and 180 then
    raise exception 'Invalid quote location or market.' using errcode='22023';
  end if;

  select * into v_rule
    from public.external_delivery_pricing_rules r
   where r.country_code = p_country_code
     and r.currency_code = p_currency_code
     and r.enabled = true
     and r.effective_from <= now()
     and (r.effective_until is null or r.effective_until > now())
     and (r.city_id = p_city_id or r.city_id is null)
   order by (r.city_id is not null) desc, r.effective_from desc, r.created_at desc
   limit 1;

  if not found then
    raise exception 'No active OBER delivery tariff is configured for this city and currency.' using errcode='P0002';
  end if;

  v_distance_m := ceil(6371000 * 2 * asin(sqrt(
    power(sin(radians(p_delivery_latitude - p_pickup_latitude) / 2), 2) +
    cos(radians(p_pickup_latitude)) * cos(radians(p_delivery_latitude)) *
    power(sin(radians(p_delivery_longitude - p_pickup_longitude) / 2), 2)
  )))::integer;

  v_extra_m := greatest(0, v_distance_m - v_rule.included_distance_meters);
  v_raw := v_rule.base_fee_minor
    + ceil(v_extra_m::numeric / 1000)::bigint * v_rule.per_kilometer_minor;
  v_total := greatest(v_rule.minimum_fee_minor, v_raw);
  if v_rule.maximum_fee_minor is not null then
    v_total := least(v_total, v_rule.maximum_fee_minor);
  end if;

  v_driver := floor(v_total::numeric * v_rule.driver_share_basis_points / 10000)::bigint;
  v_platform := v_total - v_driver;

  return jsonb_build_object(
    'pricing_rule_id', v_rule.id,
    'country_code', v_rule.country_code,
    'city_id', v_rule.city_id,
    'currency_code', v_rule.currency_code,
    'distance_meters', v_distance_m,
    'distance_method', 'haversine_straight_line',
    'customer_fee_minor', v_total,
    'driver_payout_minor', v_driver,
    'platform_fee_minor', v_platform,
    'quote_expires_at', now() + interval '5 minutes',
    'snapshot', jsonb_build_object(
      'rule_id', v_rule.id,
      'rule_name', v_rule.rule_name,
      'effective_from', v_rule.effective_from,
      'base_fee_minor', v_rule.base_fee_minor,
      'included_distance_meters', v_rule.included_distance_meters,
      'per_kilometer_minor', v_rule.per_kilometer_minor,
      'minimum_fee_minor', v_rule.minimum_fee_minor,
      'maximum_fee_minor', v_rule.maximum_fee_minor,
      'driver_share_basis_points', v_rule.driver_share_basis_points,
      'distance_meters', v_distance_m,
      'distance_method', 'haversine_straight_line',
      'customer_fee_minor', v_total,
      'driver_payout_minor', v_driver,
      'platform_fee_minor', v_platform
    )
  );
end;
$function$;

revoke all on function public.ober_quote_external_delivery(text, uuid, text, double precision, double precision, double precision, double precision) from public, anon, authenticated;
grant execute on function public.ober_quote_external_delivery(text, uuid, text, double precision, double precision, double precision, double precision) to service_role;
