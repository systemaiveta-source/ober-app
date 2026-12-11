-- Allow the authenticated driver dashboard to read only its own partner-delivery earnings.
-- The existing RLS policy "assigned drivers read own delivery earnings" remains the row-level guard.
grant select (
  id,
  external_order_id,
  store_name,
  pickup_address,
  delivery_address,
  currency_code,
  delivery_fee_minor,
  driver_payout_minor,
  platform_fee_minor,
  status,
  created_at,
  delivered_at,
  assigned_driver_user_id
) on public.external_delivery_orders to authenticated;
