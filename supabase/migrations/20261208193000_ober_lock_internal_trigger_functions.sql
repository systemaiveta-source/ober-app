-- Trigger functions are internal implementation details, never callable as RPC endpoints.
revoke all on function public.ober_debit_trip_commission() from public, anon, authenticated;
revoke all on function public.ober_check_driver_wallet_before_accept() from public, anon, authenticated;
revoke all on function public.ober_validate_driver_approval() from public, anon, authenticated;
revoke all on function public.ober_guard_driver_vehicle_verification() from public, anon, authenticated;

-- Cache auth.uid() once per statement in owner policies.
drop policy if exists "drivers read own documents" on public.driver_documents;
create policy "drivers read own documents" on public.driver_documents for select to authenticated using ((select auth.uid()) = driver_user_id);
drop policy if exists "drivers submit own documents" on public.driver_documents;
create policy "drivers submit own documents" on public.driver_documents for insert to authenticated with check ((select auth.uid()) = driver_user_id and status='pending' and reviewed_by is null);
drop policy if exists "drivers replace own pending documents" on public.driver_documents;
create policy "drivers replace own pending documents" on public.driver_documents for update to authenticated using ((select auth.uid()) = driver_user_id and status <> 'approved') with check ((select auth.uid()) = driver_user_id and status='pending' and reviewed_by is null);
drop policy if exists "drivers read own wallet" on public.driver_wallets;
create policy "drivers read own wallet" on public.driver_wallets for select to authenticated using ((select auth.uid()) = driver_user_id);
drop policy if exists "drivers read own wallet ledger" on public.wallet_transactions;
create policy "drivers read own wallet ledger" on public.wallet_transactions for select to authenticated using ((select auth.uid()) = driver_user_id);
drop policy if exists "drivers read own topups" on public.wallet_topup_requests;
create policy "drivers read own topups" on public.wallet_topup_requests for select to authenticated using ((select auth.uid()) = driver_user_id);
drop policy if exists "drivers request own topups" on public.wallet_topup_requests;
create policy "drivers request own topups" on public.wallet_topup_requests for insert to authenticated with check ((select auth.uid()) = driver_user_id and status='pending' and reviewed_by is null);
drop policy if exists "drivers manage own payout methods" on public.driver_payment_methods;
create policy "drivers manage own payout methods" on public.driver_payment_methods for all to authenticated using ((select auth.uid()) = driver_user_id) with check ((select auth.uid()) = driver_user_id);
