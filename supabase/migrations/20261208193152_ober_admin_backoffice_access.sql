-- Give authorized OBER administrators read access to operational back-office data.
-- Existing customer/driver policies remain in place; these are additive admin-only policies.
drop policy if exists "admins read all profiles for backoffice" on public.profiles;
create policy "admins read all profiles for backoffice"
on public.profiles for select to authenticated
using (public.ober_is_admin());

drop policy if exists "admins read all user roles for backoffice" on public.user_roles;
create policy "admins read all user roles for backoffice"
on public.user_roles for select to authenticated
using (public.ober_is_admin());

drop policy if exists "admins read driver applications for backoffice" on public.driver_applications;
create policy "admins read driver applications for backoffice"
on public.driver_applications for select to authenticated
using (public.ober_is_admin());

drop policy if exists "admins read all rides for dispatch" on public.ride_requests;
create policy "admins read all rides for dispatch"
on public.ride_requests for select to authenticated
using (public.ober_is_admin());

drop policy if exists "admins read ride event history" on public.ride_status_events;
create policy "admins read ride event history"
on public.ride_status_events for select to authenticated
using (public.ober_is_admin());

drop policy if exists "admins read driver live locations for dispatch" on public.driver_live_locations;
create policy "admins read driver live locations for dispatch"
on public.driver_live_locations for select to authenticated
using (public.ober_is_admin());

drop policy if exists "admins read driver wallets for finance" on public.driver_wallets;
create policy "admins read driver wallets for finance"
on public.driver_wallets for select to authenticated
using (public.ober_is_admin());

drop policy if exists "admins read wallet transactions for finance" on public.wallet_transactions;
create policy "admins read wallet transactions for finance"
on public.wallet_transactions for select to authenticated
using (public.ober_is_admin());
