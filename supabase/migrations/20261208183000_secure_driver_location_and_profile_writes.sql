-- Secure driver location writes and expose only to active ride participants.
drop policy if exists "drivers publish own live location" on public.driver_live_locations;
drop policy if exists "drivers update own live location" on public.driver_live_locations;
drop policy if exists "drivers read own live location" on public.driver_live_locations;
revoke insert, update on public.driver_live_locations from authenticated;
grant select on public.driver_live_locations to authenticated;
create policy "drivers and active ride customers read driver location"
on public.driver_live_locations for select to authenticated
using (
 driver_user_id = (select auth.uid())
 or exists (
  select 1 from public.ride_requests r
  where r.driver_user_id = driver_live_locations.driver_user_id
   and r.customer_user_id = (select auth.uid())
   and r.status in ('accepted','driver_arriving','in_progress')
 )
);
drop policy if exists "drivers create own driver profile" on public.driver_profiles;
create policy "drivers create pending own profile"
on public.driver_profiles for insert to authenticated
with check (
 (select auth.uid()) = user_id and onboarding_status = 'pending'
 and availability_status = 'offline' and completed_trips = 0 and rating = 5.00
);
drop policy if exists "drivers update own driver profile" on public.driver_profiles;
revoke update on public.driver_profiles from authenticated;
drop policy if exists "drivers add own vehicles" on public.driver_vehicles;
create policy "drivers add pending own vehicles"
on public.driver_vehicles for insert to authenticated
with check (
 (select auth.uid()) = driver_user_id and verification_status = 'pending' and is_active = false
);
drop policy if exists "drivers update own vehicles" on public.driver_vehicles;
revoke update on public.driver_vehicles from authenticated;
