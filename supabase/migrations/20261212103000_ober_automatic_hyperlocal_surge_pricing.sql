-- Automatic hyperlocal demand pricing for OBER.
-- Uses aggregate local requests and eligible nearby drivers; never passenger identity.
create table if not exists public.market_surge_settings (
  id uuid primary key default gen_random_uuid(),
  country_code char(2) not null references public.countries(code) on delete cascade,
  city_id uuid references public.cities(id) on delete cascade,
  service_code text not null references public.service_types(code),
  is_enabled boolean not null default true,
  max_multiplier numeric(6,3) not null default 2.000 check (max_multiplier between 1 and 5),
  demand_window_minutes smallint not null default 10 check (demand_window_minutes between 3 and 30),
  driver_location_fresh_seconds smallint not null default 90 check (driver_location_fresh_seconds between 30 and 300),
  zone_cell_degrees numeric(6,4) not null default 0.0100 check (zone_cell_degrees between 0.0025 and 0.05),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
create unique index if not exists market_surge_settings_scope_unique
  on public.market_surge_settings(country_code, coalesce(city_id,'00000000-0000-0000-0000-000000000000'::uuid),service_code);
create index if not exists market_surge_settings_market_idx on public.market_surge_settings(country_code,service_code,city_id);

insert into public.market_surge_settings(country_code,city_id,service_code)
select m.country_code,null,s.code from public.market_settings m
cross join public.service_types s where m.is_enabled and s.is_enabled
  and s.code = any(m.enabled_service_codes)
on conflict do nothing;

alter table public.market_surge_settings enable row level security;
revoke all on public.market_surge_settings from anon, authenticated;
grant select,insert,update,delete on public.market_surge_settings to service_role;

alter table public.fare_quotes
  add column if not exists surge_multiplier numeric(6,3) not null default 1.000,
  add column if not exists surge_zone_key text,
  add column if not exists surge_reason text not null default 'normal',
  add column if not exists traffic_aware boolean not null default false,
  add column if not exists routing_provider text not null default 'osrm' check (routing_provider in ('osrm','google_routes'));

create index if not exists ride_requests_surge_demand_idx
  on public.ride_requests(country_code,city_id,service_code,status,requested_at desc);

create or replace function public.ober_calculate_market_surge(
  p_country_code text,p_city_id uuid,p_service_code text,p_latitude numeric,p_longitude numeric
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_setting public.market_surge_settings%rowtype;
  v_cell numeric; v_lat_cell bigint; v_lon_cell bigint;
  v_demand integer := 0; v_supply integer := 0; v_ratio numeric := 0;
  v_multiplier numeric := 1; v_reason text := 'normal'; v_zone text;
begin
  if p_country_code !~ '^[A-Z]{2}$' or p_service_code not in ('taxi','moto_taxi','delivery','package')
    or p_latitude is null or p_latitude < -90 or p_latitude > 90
    or p_longitude is null or p_longitude < -180 or p_longitude > 180 then
    raise exception 'Invalid surge market or coordinates' using errcode='22023';
  end if;

  select * into v_setting from public.market_surge_settings
  where country_code=p_country_code and service_code=p_service_code and city_id is not distinct from p_city_id limit 1;
  if not found and p_city_id is not null then
    select * into v_setting from public.market_surge_settings
    where country_code=p_country_code and service_code=p_service_code and city_id is null limit 1;
  end if;
  if not found or not v_setting.is_enabled then
    return jsonb_build_object('multiplier',1.000,'reason','disabled','zone_key',null,'demand',0,'supply',0);
  end if;

  v_cell:=v_setting.zone_cell_degrees;
  v_lat_cell:=floor(p_latitude/v_cell)::bigint;
  v_lon_cell:=floor(p_longitude/v_cell)::bigint;
  v_zone:=p_country_code||':'||coalesce(p_city_id::text,'country')||':'||p_service_code||':'||v_lat_cell||':'||v_lon_cell;

  select count(*)::integer into v_demand from public.ride_requests r
  where r.country_code=p_country_code and (p_city_id is null or r.city_id=p_city_id)
    and r.service_code=p_service_code and r.status in ('requested','searching')
    and r.requested_at>=now()-make_interval(mins=>v_setting.demand_window_minutes)
    and floor(r.pickup_latitude/v_cell)::bigint=v_lat_cell
    and floor(r.pickup_longitude/v_cell)::bigint=v_lon_cell;

  select count(distinct d.user_id)::integer into v_supply
  from public.driver_profiles d
  join public.driver_live_locations l on l.driver_user_id=d.user_id
  join public.driver_vehicles v on v.driver_user_id=d.user_id and v.service_code=p_service_code
    and v.verification_status='approved' and v.is_active
  where d.country_code=p_country_code and (p_city_id is null or d.city_id=p_city_id)
    and d.onboarding_status='approved' and d.availability_status='available'
    and d.archived_at is null and d.suspended_at is null
    and l.ride_id is null and l.recorded_at>=now()-make_interval(secs=>v_setting.driver_location_fresh_seconds)
    and floor(l.latitude/v_cell)::bigint=v_lat_cell and floor(l.longitude/v_cell)::bigint=v_lon_cell;

  v_ratio:=case when v_supply=0 then 999.000 else v_demand::numeric/v_supply end;
  if v_demand=0 or v_ratio<0.75 then v_multiplier:=1.000;
  elsif v_ratio<1.25 then v_multiplier:=1.100; v_reason:='moderate_demand';
  elsif v_ratio<2.00 then v_multiplier:=1.250; v_reason:='high_demand';
  elsif v_ratio<3.00 then v_multiplier:=1.500; v_reason:='very_high_demand';
  elsif v_ratio<4.00 then v_multiplier:=1.750; v_reason:='exceptional_demand';
  elsif v_ratio<5.00 then v_multiplier:=2.000; v_reason:='exceptional_demand';
  elsif v_ratio<6.00 then v_multiplier:=2.500; v_reason:='exceptional_demand';
  elsif v_ratio<8.00 then v_multiplier:=3.000; v_reason:='exceptional_demand';
  elsif v_ratio<10.00 then v_multiplier:=4.000; v_reason:='exceptional_demand';
  else v_multiplier:=5.000; v_reason:='exceptional_demand'; end if;
  v_multiplier:=least(v_multiplier,v_setting.max_multiplier);
  return jsonb_build_object('multiplier',v_multiplier,'reason',v_reason,'zone_key',v_zone,
    'demand',v_demand,'supply',v_supply,'ratio',round(v_ratio,3),'updated_at',now());
end;
$$;
revoke all on function public.ober_calculate_market_surge(text,uuid,text,numeric,numeric) from public,anon,authenticated;
grant execute on function public.ober_calculate_market_surge(text,uuid,text,numeric,numeric) to service_role;


-- Keep the dynamic-pricing configuration in sync as new markets and services
-- are enabled. Only market-enabled service categories receive settings.
create or replace function public.ober_seed_market_surge_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'market_settings' then
    if new.is_enabled then
      insert into public.market_surge_settings(country_code, city_id, service_code)
      select new.country_code, null, s.code
      from public.service_types s
      where s.is_enabled and s.code = any(new.enabled_service_codes)
      on conflict do nothing;
    end if;
  elsif tg_table_name = 'service_types' then
    if new.is_enabled then
      insert into public.market_surge_settings(country_code, city_id, service_code)
      select m.country_code, null, new.code
      from public.market_settings m
      where m.is_enabled and new.code = any(m.enabled_service_codes)
      on conflict do nothing;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.ober_seed_market_surge_settings() from public, anon, authenticated;

drop trigger if exists market_settings_seed_surge on public.market_settings;
create trigger market_settings_seed_surge
after insert or update on public.market_settings
for each row execute function public.ober_seed_market_surge_settings();

drop trigger if exists service_types_seed_surge on public.service_types;
create trigger service_types_seed_surge
after insert or update on public.service_types
for each row execute function public.ober_seed_market_surge_settings();
