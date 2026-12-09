-- Allow a passenger to switch an accepted cash ride to one active payout method offered by the assigned driver.
alter table public.ride_requests
  add column if not exists payment_method_id uuid references public.driver_payment_methods(id) on delete set null;

create index if not exists ride_requests_payment_method_id_idx
  on public.ride_requests(payment_method_id)
  where payment_method_id is not null;
