-- Schema companion for the global market currency feature.
-- The production migration was applied through Supabase MCP before this source commit.
create table if not exists public.platform_settings (
  id boolean primary key default true check (id = true),
  settlement_currency_code text not null references public.currencies(code),
  default_locale text not null default 'es',
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
create table if not exists public.market_settings (
  country_code char(2) primary key references public.countries(code) on delete cascade,
  is_enabled boolean not null default false,
  default_currency_code text not null references public.currencies(code),
  settlement_currency_code text not null references public.currencies(code),
  accepted_driver_currency_codes text[] not null default '{}',
  default_locale text not null default 'es',
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
alter table public.driver_profiles add column if not exists payout_currency_code text references public.currencies(code);
alter table public.driver_profiles add column if not exists accepted_currency_codes text[] not null default '{}';
insert into public.platform_settings(id, settlement_currency_code, default_locale) values (true,'NIO','es') on conflict (id) do nothing;
insert into public.market_settings(country_code,is_enabled,default_currency_code,settlement_currency_code,accepted_driver_currency_codes,default_locale)
values ('NI',true,'NIO','NIO',array['NIO'],'es-NI')
on conflict (country_code) do update set is_enabled=true,default_currency_code='NIO',settlement_currency_code='NIO',accepted_driver_currency_codes=array['NIO'],default_locale='es-NI',updated_at=now();
alter table public.platform_settings enable row level security;
alter table public.market_settings enable row level security;
grant select on public.platform_settings,public.market_settings to anon,authenticated;
drop policy if exists "public can read platform settings" on public.platform_settings;
create policy "public can read platform settings" on public.platform_settings for select to anon,authenticated using (true);
drop policy if exists "public can read enabled market settings" on public.market_settings;
create policy "public can read enabled market settings" on public.market_settings for select to anon,authenticated using (is_enabled);
create or replace function public.create_ober_profile_defaults() returns trigger language plpgsql security definer set search_path=public as $$
declare v_country char(2); v_currency text; v_locale text;
begin
 v_country:=upper(left(coalesce(new.raw_user_meta_data->>'country_code','NI'),2));
 select default_currency_code,default_locale into v_currency,v_locale from public.countries where code=v_country and is_enabled=true;
 if not found then v_country:='NI'; select default_currency_code,default_locale into v_currency,v_locale from public.countries where code='NI'; end if;
 insert into public.profiles(id,country_code,preferred_currency_code,locale)
 values(new.id,v_country,coalesce(new.raw_user_meta_data->>'preferred_currency_code',v_currency),coalesce(new.raw_user_meta_data->>'locale',v_locale,'es'))
 on conflict(id) do nothing;
 return new;
end; $$;
drop trigger if exists create_ober_profile_defaults_after_signup on auth.users;
create trigger create_ober_profile_defaults_after_signup after insert on auth.users for each row execute function public.create_ober_profile_defaults();
create index if not exists market_settings_enabled_idx on public.market_settings(is_enabled,country_code);
