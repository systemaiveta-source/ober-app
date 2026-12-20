-- Associate live GPS and route history with an assigned external delivery.
alter table public.driver_live_locations
  add column if not exists external_delivery_order_id uuid
  references public.external_delivery_orders(id) on delete set null;

alter table public.driver_route_history
  add column if not exists external_delivery_order_id uuid
  references public.external_delivery_orders(id) on delete set null;

create index if not exists driver_route_history_external_delivery_time_idx
  on public.driver_route_history(external_delivery_order_id, recorded_at)
  where external_delivery_order_id is not null;

create or replace function public.archive_driver_live_location()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v_country char(2); v_city uuid;
begin
  select dp.country_code, dp.city_id into v_country, v_city
  from public.driver_profiles dp where dp.user_id = new.driver_user_id;
  if tg_op = 'INSERT' or
     (old.latitude is distinct from new.latitude
      or old.longitude is distinct from new.longitude
      or old.ride_id is distinct from new.ride_id
      or old.external_delivery_order_id is distinct from new.external_delivery_order_id) then
    insert into public.driver_route_history(
      driver_user_id, ride_id, external_delivery_order_id, country_code, city_id,
      latitude, longitude, heading_degrees, speed_mps, recorded_at
    )
    values(
      new.driver_user_id, new.ride_id, new.external_delivery_order_id, v_country, v_city,
      new.latitude, new.longitude, new.heading_degrees, new.speed_mps, new.recorded_at
    );
  end if;
  return new;
end;
$$;

revoke all on function public.archive_driver_live_location() from public, anon, authenticated;
