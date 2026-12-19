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
