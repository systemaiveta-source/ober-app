-- OBER market pricing and immutable fare quote foundation.
-- Client apps may read active rate cards but cannot create or alter prices/quotes.
create table public.fare_rate_cards (
  id uuid primary key default gen_random_uuid(),
  country_code char(2) not null references public.countries(code),
  city_id uuid references public.cities(id),
  service_code text not null references public.service_types(code),
  currency_code text not null references public.currencies(code),
  currency_exponent smallint not null check (currency_exponent between 0 and 4),
  base_fare_minor bigint not null default 0 check (base_fare_minor >= 0),
  booking_fee_minor bigint not null default 0 check (booking_fee_minor >= 0),
  per_kilometer_minor bigint not null default 0 check (per_kilometer_minor >= 0),
  per_minute_minor bigint not null default 0 check (per_minute_minor >= 0),
  minimum_fare_minor bigint not null default 0 check (minimum_fare_minor >= 0),
  rounding_increment_minor bigint not null default 1 check (rounding_increment_minor > 0),
  surge_multiplier numeric(6,3) not null default 1.000 check (surge_multiplier between 1 and 10),
  is_active boolean not null default false,
  effective_from timestamptz not null default now(),
  effective_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (effective_until is null or effective_until > effective_from)
);
create unique index fare_rate_cards_market_unique
  on public.fare_rate_cards(country_code, coalesce(city_id, '00000000-0000-0000-0000-000000000000'::uuid), service_code, currency_code)
  where is_active = true;
create index fare_rate_cards_lookup_idx
  on public.fare_rate_cards(country_code, city_id, service_code, is_active, effective_from desc);

create table public.fare_quotes (
  id uuid primary key default gen_random_uuid(),
  customer_user_id uuid not null references auth.users(id) on delete cascade,
  rate_card_id uuid not null references public.fare_rate_cards(id),
  country_code char(2) not null references public.countries(code),
  city_id uuid references public.cities(id),
  service_code text not null references public.service_types(code),
  currency_code text not null references public.currencies(code),
  currency_exponent smallint not null check (currency_exponent between 0 and 4),
  distance_meters integer not null check (distance_meters >= 0),
  duration_seconds integer not null check (duration_seconds >= 0),
  amount_minor bigint not null check (amount_minor >= 0),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at)
);
create index fare_quotes_customer_idx on public.fare_quotes(customer_user_id, created_at desc);
create index fare_quotes_expiry_idx on public.fare_quotes(expires_at) where consumed_at is null;

alter table public.fare_rate_cards enable row level security;
alter table public.fare_quotes enable row level security;
grant select on public.fare_rate_cards to anon, authenticated;
grant select on public.fare_quotes to authenticated;

create policy "customers read active market rate cards"
  on public.fare_rate_cards for select to anon, authenticated
  using (is_active and effective_from <= now() and (effective_until is null or effective_until > now()));

create policy "customers read own fare quotes"
  on public.fare_quotes for select to authenticated
  using ((select auth.uid()) = customer_user_id);

alter table public.ride_requests add column fare_quote_id uuid references public.fare_quotes(id);
drop policy if exists "customers create own ride requests" on public.ride_requests;
create policy "customers create unpriced own ride requests"
  on public.ride_requests for insert to authenticated
  with check (
    (select auth.uid()) = customer_user_id
    and driver_user_id is null
    and status = 'requested'
    and estimated_fare_minor is null
    and final_fare_minor is null
    and fare_quote_id is null
  );
create index ride_requests_fare_quote_idx on public.ride_requests(fare_quote_id) where fare_quote_id is not null;
