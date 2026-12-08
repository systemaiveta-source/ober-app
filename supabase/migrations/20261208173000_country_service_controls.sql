-- Keep each country's service availability independently configurable.
alter table public.market_settings
  add column if not exists enabled_service_codes text[] not null default '{}'::text[];

-- Existing active markets retain their previously required Taxi service.
update public.market_settings
set enabled_service_codes = array['taxi']::text[]
where is_enabled = true
  and coalesce(cardinality(enabled_service_codes), 0) = 0;

alter table public.market_settings
  drop constraint if exists market_settings_enabled_service_codes_check;

alter table public.market_settings
  add constraint market_settings_enabled_service_codes_check
  check (enabled_service_codes <@ array['taxi', 'moto_taxi', 'delivery', 'package']::text[]);
