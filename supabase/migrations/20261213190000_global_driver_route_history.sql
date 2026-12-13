-- Global Super Admin fleet monitoring: secure daily GPS route history.
create table if not exists public.driver_route_history (
  id bigint generated always as identity primary key,
  driver_user_id uuid not null,
  ride_id uuid null references public.ride_requests(id) on delete set null,
  country_code char(2),
  city_id uuid references public.cities(id) on delete set null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  heading_degrees numeric,
  speed_mps numeric,
  recorded_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists driver_route_history_driver_time_idx on public.driver_route_history(driver_user_id, recorded_at desc);
create index if not exists driver_route_history_ride_time_idx on public.driver_route_history(ride_id, recorded_at) where ride_id is not null;
create index if not exists driver_route_history_country_time_idx on public.driver_route_history(country_code, recorded_at desc);

alter table public.driver_route_history enable row level security;
drop policy if exists "admins read global driver route history" on public.driver_route_history;
create policy "admins read global driver route history"
on public.driver_route_history for select to authenticated
using (public.ober_is_admin());
revoke all on public.driver_route_history from anon, authenticated;
grant select on public.driver_route_history to authenticated;

create or replace function public.archive_driver_live_location()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v_country char(2); v_city uuid;
begin
  select dp.country_code, dp.city_id into v_country, v_city
  from public.driver_profiles dp where dp.user_id = new.driver_user_id;
  if tg_op = 'INSERT' or
     (old.latitude is distinct from new.latitude or old.longitude is distinct from new.longitude or old.ride_id is distinct from new.ride_id) then
    insert into public.driver_route_history(driver_user_id, ride_id, country_code, city_id, latitude, longitude, heading_degrees, speed_mps, recorded_at)
    values(new.driver_user_id, new.ride_id, v_country, v_city, new.latitude, new.longitude, new.heading_degrees, new.speed_mps, new.recorded_at);
  end if;
  return new;
end;
$$;
drop trigger if exists archive_driver_live_location_after_write on public.driver_live_locations;
create trigger archive_driver_live_location_after_write
after insert or update on public.driver_live_locations
for each row execute function public.archive_driver_live_location();

-- The function is only callable by its trigger, not directly through the Data API.
revoke all on function public.archive_driver_live_location() from public, anon, authenticated;

-- Preserve the last known position when enabling the new history feature.
insert into public.driver_route_history(driver_user_id,ride_id,country_code,city_id,latitude,longitude,heading_degrees,speed_mps,recorded_at)
select l.driver_user_id,l.ride_id,d.country_code,d.city_id,l.latitude,l.longitude,l.heading_degrees,l.speed_mps,l.recorded_at
from public.driver_live_locations l
left join public.driver_profiles d on d.user_id=l.driver_user_id
where not exists (
  select 1 from public.driver_route_history h
  where h.driver_user_id=l.driver_user_id and h.recorded_at=l.recorded_at
);
