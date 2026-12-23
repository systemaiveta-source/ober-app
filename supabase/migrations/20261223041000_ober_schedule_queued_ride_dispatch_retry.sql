-- Schedule retries for queued public ride dispatches. Keep delivery-offer worker separate.
select cron.schedule(
  'ober-ride-dispatch-retry',
  '10 seconds',
  'select public.ober_dispatch_expired_ride_offers();'
);