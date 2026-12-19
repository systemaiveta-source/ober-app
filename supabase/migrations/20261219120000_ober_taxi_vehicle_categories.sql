-- Taxi-only vehicle classes. NULL preserves legacy records and is interpreted as Economico.
alter table public.driver_vehicles
  add column if not exists vehicle_category text;

alter table public.fare_rate_cards
  add column if not exists vehicle_category text;

alter table public.fare_quotes
  add column if not exists vehicle_category text;

alter table public.ride_requests
  add column if not exists vehicle_category text;

alter table public.ride_requests
  add column if not exists commission_bps_snapshot integer;

alter table public.ride_requests
  add column if not exists minimum_commission_minor_snapshot bigint;

alter table public.driver_vehicles
  add constraint driver_vehicles_vehicle_category_check
  check (vehicle_category is null or vehicle_category in ('economico','estandar','comfort','xl','premium'));

alter table public.fare_rate_cards
  add constraint fare_rate_cards_vehicle_category_check
  check (vehicle_category is null or vehicle_category in ('economico','estandar','comfort','xl','premium'));

alter table public.fare_quotes
  add constraint fare_quotes_vehicle_category_check
  check (vehicle_category is null or vehicle_category in ('economico','estandar','comfort','xl','premium'));

alter table public.ride_requests
  add constraint ride_requests_vehicle_category_check
  check (vehicle_category is null or vehicle_category in ('economico','estandar','comfort','xl','premium'));

-- Existing Taxi vehicles and fare cards remain Economico; other services stay NULL.
update public.driver_vehicles
   set vehicle_category = 'economico'
 where service_code = 'taxi' and vehicle_category is null;

update public.fare_rate_cards
   set vehicle_category = 'economico'
 where service_code = 'taxi' and vehicle_category is null;

update public.fare_quotes
   set vehicle_category = 'economico'
 where service_code = 'taxi' and vehicle_category is null;

update public.ride_requests
   set vehicle_category = 'economico'
 where service_code = 'taxi' and vehicle_category is null;

create index if not exists fare_rate_cards_taxi_category_lookup_idx
  on public.fare_rate_cards(country_code, city_id, currency_code, vehicle_category, is_active, effective_from)
  where service_code = 'taxi';

create index if not exists driver_vehicles_taxi_category_eligibility_idx
  on public.driver_vehicles(driver_user_id, vehicle_category)
  where service_code = 'taxi' and is_active and verification_status = 'approved';

create table if not exists public.taxi_category_commissions (
  id uuid primary key default gen_random_uuid(),
  country_code character(2) not null,
  vehicle_category text not null check (vehicle_category in ('economico','estandar','comfort','xl','premium')),
  commission_bps integer not null check (commission_bps between 0 and 10000),
  minimum_commission_minor bigint not null default 0 check (minimum_commission_minor >= 0),
  is_active boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique(country_code, vehicle_category)
);

-- One authoritative hierarchy helper shared by dispatch/acceptance validation.
create or replace function public.ober_taxi_vehicle_can_serve_category(
  p_vehicle_category text,
  p_requested_category text
) returns boolean
language sql
immutable
set search_path = ''
as $function$
  select
    case coalesce(p_vehicle_category, 'economico')
      when 'economico' then 1
      when 'estandar' then 2
      when 'comfort' then 3
      when 'xl' then 4
      when 'premium' then 5
      else 0
    end
    >=
    case coalesce(p_requested_category, 'economico')
      when 'economico' then 1
      when 'estandar' then 2
      when 'comfort' then 3
      when 'xl' then 4
      when 'premium' then 5
      else 99
    end;
$function$;

comment on function public.ober_taxi_vehicle_can_serve_category(text,text) is
  'Taxi-only hierarchy: superior class can serve same or lower requested class; never the reverse.';

-- Complete Taxi category snapshots, hierarchical dispatch, and category-specific commission enforcement.
alter table public.fare_quotes
  add column if not exists commission_bps_snapshot integer,
  add column if not exists minimum_commission_minor_snapshot bigint;

alter table public.taxi_category_commissions enable row level security;
revoke all on public.taxi_category_commissions from anon, authenticated;

-- Preserve legacy commission configuration as fallback; category rows override it for Taxi.
do $migration$
declare
  fn text;
  original text;
  changed text;
begin
  -- Apply vehicle hierarchy inside the authoritative sequential dispatcher.
  select pg_get_functiondef('private.ober_offer_next_driver(uuid)'::regprocedure) into fn;
  original := '        and dv.service_code = v_ride.service_code' || E'
' ||
              '        and dv.verification_status = ''approved''' || E'
' ||
              '        and dv.is_active = true' || E'
' ||
              '        and (dv.registration_country is null or dv.registration_country = v_ride.country_code)';
  changed := '        and dv.service_code = v_ride.service_code' || E'
' ||
             '        and (v_ride.service_code <> ''taxi'' or public.ober_taxi_vehicle_can_serve_category(dv.vehicle_category, v_ride.vehicle_category))' || E'
' ||
             '        and dv.verification_status = ''approved''' || E'
' ||
             '        and dv.is_active = true' || E'
' ||
             '        and (dv.registration_country is null or dv.registration_country = v_ride.country_code)';
  if position(original in fn) = 0 then raise exception 'Could not patch Taxi vehicle hierarchy into dispatcher'; end if;
  fn := replace(fn, original, changed);
  original := '  join public.platform_commissions pc' || E'
' ||
              '    on pc.country_code = v_ride.country_code' || E'
' ||
              '   and pc.service_code = v_ride.service_code' || E'
' ||
              '   and pc.is_active = true';
  changed := '  join lateral (' || E'
' ||
             '    select coalesce(tcc.commission_bps, pc.commission_bps) as commission_bps,' || E'
' ||
             '           coalesce(tcc.minimum_commission_minor, pc.minimum_commission_minor) as minimum_commission_minor' || E'
' ||
             '      from public.platform_commissions pc' || E'
' ||
             '      left join public.taxi_category_commissions tcc' || E'
' ||
             '        on v_ride.service_code = ''taxi''' || E'
' ||
             '       and tcc.country_code = v_ride.country_code' || E'
' ||
             '       and tcc.vehicle_category = coalesce(v_ride.vehicle_category, ''economico'')' || E'
' ||
             '       and tcc.is_active = true' || E'
' ||
             '     where pc.country_code = v_ride.country_code' || E'
' ||
             '       and pc.service_code = v_ride.service_code' || E'
' ||
             '       and pc.is_active = true' || E'
' ||
             '  ) pc on true';
  if position(original in fn) = 0 then raise exception 'Could not patch Taxi commission lookup into dispatcher'; end if;
  fn := replace(fn, original, changed);
  execute fn;

  -- Copy category and immutable commission snapshots from the quote to the ride for both RPC overloads.
  for fn in
    select pg_get_functiondef(p.oid)
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='create_ride_from_fare_quote'
  loop
    original := 'fare_quote_id, passenger_count';
    changed := 'fare_quote_id, passenger_count, vehicle_category, commission_bps_snapshot, minimum_commission_minor_snapshot';
    if position(original in fn) > 0 then
      fn := replace(fn, original, changed);
      original := 'v_quote.id, p_passenger_count';
      changed := 'v_quote.id, p_passenger_count, v_quote.vehicle_category, v_quote.commission_bps_snapshot, v_quote.minimum_commission_minor_snapshot';
      if position(original in fn) = 0 then raise exception 'Could not patch ride values for fare quote overload'; end if;
      fn := replace(fn, original, changed);
    else
      original := 'fare_quote_id,passenger_count,payment_method';
      changed := 'fare_quote_id,passenger_count,payment_method,vehicle_category,commission_bps_snapshot,minimum_commission_minor_snapshot';
      if position(original in fn) = 0 then raise exception 'Could not patch ride columns for payment-method overload'; end if;
      fn := replace(fn, original, changed);
      original := 'v_quote.id,p_passenger_count,p_payment_method';
      changed := 'v_quote.id,p_passenger_count,p_payment_method,v_quote.vehicle_category,v_quote.commission_bps_snapshot,v_quote.minimum_commission_minor_snapshot';
      if position(original in fn) = 0 then raise exception 'Could not patch ride values for payment-method overload'; end if;
      fn := replace(fn, original, changed);
    end if;
    execute fn;
  end loop;

  -- Triggers keep the quote-time commission immutable when accepting/completing old or new rides.
  for fn in
    select pg_get_functiondef(p.oid)
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('ober_check_driver_wallet_before_accept','ober_debit_trip_commission')
  loop
    original := '    IF NOT FOUND THEN RAISE EXCEPTION ''Platform commission is not configured for this market and service''; END IF;';
    changed := original || E'\n' ||
      '    IF new.service_code = ''taxi'' AND new.commission_bps_snapshot IS NOT NULL THEN' || E'\n' ||
      '      r.commission_bps := new.commission_bps_snapshot;' || E'\n' ||
      '      r.minimum_commission_minor := coalesce(new.minimum_commission_minor_snapshot, 0);' || E'\n' ||
      '    END IF;';
    if position(original in fn) = 0 then raise exception 'Could not patch commission snapshot trigger'; end if;
    fn := replace(fn, original, changed);
    execute fn;
  end loop;
end
$migration$;

