-- Keep the existing consolidated admin-read policies and remove duplicate back-office policies.
drop policy if exists "admins read all profiles for backoffice" on public.profiles;
drop policy if exists "admins read driver applications for backoffice" on public.driver_applications;
drop policy if exists "admins read all rides for dispatch" on public.ride_requests;
drop policy if exists "admins read ride event history" on public.ride_status_events;
drop policy if exists "admins read driver live locations for dispatch" on public.driver_live_locations;
drop policy if exists "admins read driver wallets for finance" on public.driver_wallets;
drop policy if exists "admins read wallet transactions for finance" on public.wallet_transactions;

-- The audited archive RPC is the canonical removal workflow; discard the duplicate helper.
drop function if exists public.ober_admin_remove_driver(uuid, text);
