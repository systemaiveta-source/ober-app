-- Isolated live GPS for WhatsShop-originated external deliveries.
-- Deliberately separate from driver_live_locations and driver_route_history.
create table if not exists public.external_delivery_live_locations (
  delivery_order_id uuid primary key
    references public.external_delivery_orders(id) on delete cascade,
  driver_user_id uuid not null
    references auth.users(id) on delete cascade,
  latitude double precision not null
    check (latitude between -90 and 90),
  longitude double precision not null
    check (longitude between -180 and 180),
  heading_degrees double precision
    check (heading_degrees is null or heading_degrees between 0 and 360),
  speed_mps double precision
    check (speed_mps is null or speed_mps between 0 and 150),
  recorded_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists external_delivery_live_locations_driver_recorded_idx
  on public.external_delivery_live_locations (driver_user_id, recorded_at desc);

alter table public.external_delivery_live_locations enable row level security;

-- No client role receives access. Edge Functions use the service role only
-- after verifying the assigned driver / partner relationship server-side.
revoke all on table public.external_delivery_live_locations from anon, authenticated;
grant select, insert, update, delete on table public.external_delivery_live_locations to service_role;
