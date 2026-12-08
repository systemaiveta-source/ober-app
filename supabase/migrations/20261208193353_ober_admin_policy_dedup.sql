-- Remove equivalent back-office SELECT policies created by earlier direct DB iterations.
-- Keep the canonical policies from 20261208193231_ober_admin_control_center.sql.
drop policy if exists "admins read driver applications for backoffice" on public.driver_applications;
drop policy if exists "admins read driver live locations for dispatch" on public.driver_live_locations;
drop policy if exists "admins read driver wallets for finance" on public.driver_wallets;
drop policy if exists "admins read all profiles for backoffice" on public.profiles;
drop policy if exists "admins read all rides for dispatch" on public.ride_requests;
drop policy if exists "admins read ride event history" on public.ride_status_events;
drop policy if exists "admins read wallet transactions for finance" on public.wallet_transactions;
