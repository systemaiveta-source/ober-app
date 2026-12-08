alter table public.driver_live_locations
  add column if not exists ride_id uuid references public.ride_requests(id) on delete cascade;

create unique index if not exists ride_requests_one_active_trip_per_driver
  on public.ride_requests(driver_user_id)
  where driver_user_id is not null
    and status in ('accepted','driver_arriving','in_progress');

drop policy if exists "drivers and active ride customers read driver location"
  on public.driver_live_locations;

create policy "drivers and assigned ride customers read driver location"
on public.driver_live_locations for select to authenticated
using (
  driver_user_id = (select auth.uid())
  or exists (
    select 1
    from public.ride_requests r
    where r.id = driver_live_locations.ride_id
      and r.driver_user_id = driver_live_locations.driver_user_id
      and r.customer_user_id = (select auth.uid())
      and r.status in ('accepted','driver_arriving','in_progress')
  )
);