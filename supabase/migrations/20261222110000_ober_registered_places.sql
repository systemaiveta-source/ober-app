create table if not exists public.ober_places (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 160),
  category text not null check (category in ('restaurant','store','hotel','hospital','shopping_center','school','university','gas_station','landmark','other')),
  address text not null check (char_length(btrim(address)) between 3 and 300),
  country_code character(2) not null references public.countries(code),
  city_id uuid null references public.cities(id),
  latitude numeric(10,7) not null check (latitude between -90 and 90),
  longitude numeric(11,7) not null check (longitude between -180 and 180),
  is_active boolean not null default true,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ober_places_city_country_match check (
    city_id is null or exists (
      select 1 from public.cities c
      where c.id = city_id and c.country_code = country_code
    )
  )
);

create index if not exists ober_places_active_country_city_idx
  on public.ober_places (country_code, city_id, is_active);
create index if not exists ober_places_name_search_idx
  on public.ober_places (lower(name));
create index if not exists ober_places_coordinates_idx
  on public.ober_places (latitude, longitude);

alter table public.ober_places enable row level security;

grant select on public.ober_places to anon, authenticated;
grant all on public.ober_places to service_role;

create policy "Active Ober places are publicly searchable"
  on public.ober_places for select
  to anon, authenticated
  using (is_active = true);

create policy "Ober admins can read every registered place"
  on public.ober_places for select
  to authenticated
  using ((select public.ober_is_admin()));
