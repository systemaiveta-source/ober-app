-- Ober Millas: passenger loyalty, referral rewards, and auditable ledger.
-- Additive only: existing driver referral and wallet tables remain untouched.

create table if not exists public.ober_millas_country_settings (
  country_code char(2) primary key references public.countries(code) on update cascade,
  currency_code text not null,
  is_program_enabled boolean not null default false,
  is_earning_enabled boolean not null default false,
  is_referrals_enabled boolean not null default false,
  is_redemption_enabled boolean not null default false,
  units_per_currency numeric(18,8) not null default 0.001,
  miles_per_currency_value numeric(18,8) not null default 10,
  referral_reward_percent numeric(7,4) not null default 5,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  constraint ober_millas_positive_rates check (units_per_currency > 0 and miles_per_currency_value > 0),
  constraint ober_millas_referral_percent check (referral_reward_percent between 0 and 100)
);

insert into public.ober_millas_country_settings
  (country_code,currency_code,is_program_enabled,is_earning_enabled,is_referrals_enabled,is_redemption_enabled,units_per_currency,miles_per_currency_value,referral_reward_percent)
values ('NI','NIO',true,true,true,false,0.001,10,5)
on conflict (country_code) do nothing;

create table if not exists public.ober_millas_accounts (
  passenger_user_id uuid primary key references auth.users(id) on delete cascade,
  referral_code text not null unique,
  referred_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  constraint ober_millas_no_self_referral check (referred_by is null or referred_by <> passenger_user_id)
);

create table if not exists public.ober_millas_ledger (
  id uuid primary key default gen_random_uuid(),
  passenger_user_id uuid not null references auth.users(id) on delete cascade,
  ride_id uuid references public.ride_requests(id) on delete set null,
  entry_type text not null check (entry_type in ('ride_earned','referral_earned','redemption','redemption_release','adjustment')),
  miles numeric(20,8) not null,
  currency_code text,
  currency_amount_minor bigint,
  related_passenger_user_id uuid references auth.users(id),
  description text not null,
  created_at timestamptz not null default now(),
  constraint ober_millas_nonzero check (miles <> 0)
);

create unique index if not exists ober_millas_ledger_ride_earning_unique
  on public.ober_millas_ledger(ride_id,passenger_user_id,entry_type)
  where ride_id is not null and entry_type in ('ride_earned','referral_earned');

create index if not exists ober_millas_ledger_passenger_created
  on public.ober_millas_ledger(passenger_user_id,created_at desc);

alter table public.ober_millas_country_settings enable row level security;
alter table public.ober_millas_accounts enable row level security;
alter table public.ober_millas_ledger enable row level security;

drop policy if exists ober_millas_settings_read on public.ober_millas_country_settings;
create policy ober_millas_settings_read on public.ober_millas_country_settings
  for select to authenticated using (true);

drop policy if exists ober_millas_accounts_read_own on public.ober_millas_accounts;
create policy ober_millas_accounts_read_own on public.ober_millas_accounts
  for select to authenticated using (passenger_user_id = (select auth.uid()));

drop policy if exists ober_millas_ledger_read_own on public.ober_millas_ledger;
create policy ober_millas_ledger_read_own on public.ober_millas_ledger
  for select to authenticated using (passenger_user_id = (select auth.uid()));

revoke insert, update, delete on public.ober_millas_country_settings from anon, authenticated;
revoke insert, update, delete on public.ober_millas_accounts from anon, authenticated;
revoke insert, update, delete on public.ober_millas_ledger from anon, authenticated;
grant select on public.ober_millas_country_settings, public.ober_millas_accounts, public.ober_millas_ledger to authenticated;

create or replace function public.ober_millas_get_account()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_country char(2);
  v_settings public.ober_millas_country_settings%rowtype;
  v_code text;
  v_balance numeric(20,8);
  v_earned numeric(20,8);
  v_referred_count bigint;
  v_history jsonb;
begin
  if v_user is null then raise exception 'Authentication required' using errcode='28000'; end if;
  select country_code into v_country from public.profiles where id=v_user;
  if v_country is null then v_country := 'NI'; end if;
  select * into v_settings from public.ober_millas_country_settings where country_code=v_country;
  if not found then
    return jsonb_build_object('enabled',false,'country_code',v_country,'balance',0,'earned',0,'referral_code',null,'referred_count',0,'currency_code',null);
  end if;
  insert into public.ober_millas_accounts(passenger_user_id,referral_code)
  values(v_user,'OM-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)))
  on conflict(passenger_user_id) do nothing;
  select referral_code into v_code from public.ober_millas_accounts where passenger_user_id=v_user;
  select coalesce(sum(miles),0),
         coalesce(sum(miles) filter(where miles>0),0)
    into v_balance,v_earned
  from public.ober_millas_ledger where passenger_user_id=v_user;
  select count(*) into v_referred_count from public.ober_millas_accounts where referred_by=v_user;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',h.id,'entry_type',h.entry_type,'miles',h.miles,'currency_code',h.currency_code,
    'description',h.description,'created_at',h.created_at
  ) order by h.created_at desc),'[]'::jsonb)
  into v_history
  from (select id,entry_type,miles,currency_code,description,created_at
        from public.ober_millas_ledger where passenger_user_id=v_user
        order by created_at desc limit 20) h;
  return jsonb_build_object(
    'enabled',v_settings.is_program_enabled,
    'earning_enabled',v_settings.is_earning_enabled,
    'referrals_enabled',v_settings.is_referrals_enabled,
    'redemption_enabled',v_settings.is_redemption_enabled,
    'country_code',v_country,'currency_code',v_settings.currency_code,
    'balance',v_balance,'earned',v_earned,'referral_code',v_code,
    'referred_count',v_referred_count,
    'units_per_currency',v_settings.units_per_currency,
    'miles_per_currency_value',v_settings.miles_per_currency_value,
    'referral_reward_percent',v_settings.referral_reward_percent,
    'recent_activity',v_history
  );
end;
$$;

create or replace function public.ober_millas_apply_referral(p_referral_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_sponsor uuid;
  v_country char(2);
  v_enabled boolean;
begin
  if v_user is null then raise exception 'Authentication required' using errcode='28000'; end if;
  select country_code into v_country from public.profiles where id=v_user;
  select is_program_enabled and is_referrals_enabled into v_enabled
    from public.ober_millas_country_settings where country_code=coalesce(v_country,'NI');
  if not coalesce(v_enabled,false) then raise exception 'Passenger referrals are not enabled in this country'; end if;
  select passenger_user_id into v_sponsor
    from public.ober_millas_accounts where upper(referral_code)=upper(trim(p_referral_code));
  if v_sponsor is null then raise exception 'Referral code not found'; end if;
  if v_sponsor=v_user then raise exception 'Self-referrals are not allowed'; end if;
  insert into public.ober_millas_accounts(passenger_user_id,referral_code,referred_by)
  values(v_user,'OM-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),v_sponsor)
  on conflict(passenger_user_id) do update
    set referred_by=case when public.ober_millas_accounts.referred_by is null then excluded.referred_by else public.ober_millas_accounts.referred_by end;
  if not exists(select 1 from public.ober_millas_accounts where passenger_user_id=v_user and referred_by=v_sponsor) then
    raise exception 'A referral can only be assigned once';
  end if;
  return jsonb_build_object('success',true);
end;
$$;

create or replace function public.ober_millas_accrue_completed_ride()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.ober_millas_country_settings%rowtype;
  v_account public.ober_millas_accounts%rowtype;
  v_base numeric;
  v_miles numeric(20,8);
  v_referral numeric(20,8);
begin
  if new.status <> 'completed' or old.status = 'completed' then return new; end if;
  if new.payment_method not in ('cash','bank_transfer') then return new; end if;
  if new.payment_method='bank_transfer' and new.payment_status <> 'paid' then return new; end if;
  select * into v_settings from public.ober_millas_country_settings
    where country_code=new.country_code and is_program_enabled and is_earning_enabled;
  if not found then return new; end if;
  v_base := greatest(coalesce(new.final_fare_minor,new.estimated_fare_minor,0),0)::numeric /
    power(10::numeric,coalesce(new.currency_exponent,2));
  v_miles := round(v_base * v_settings.units_per_currency,8);
  if v_miles <= 0 then return new; end if;
  insert into public.ober_millas_accounts(passenger_user_id,referral_code)
  values(new.customer_user_id,'OM-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)))
  on conflict(passenger_user_id) do nothing;
  insert into public.ober_millas_ledger(passenger_user_id,ride_id,entry_type,miles,currency_code,currency_amount_minor,description)
  values(new.customer_user_id,new.id,'ride_earned',v_miles,new.currency_code,coalesce(new.final_fare_minor,new.estimated_fare_minor),'Millas por viaje completado')
  on conflict do nothing;
  select * into v_account from public.ober_millas_accounts where passenger_user_id=new.customer_user_id;
  if v_account.referred_by is not null and v_settings.is_referrals_enabled then
    v_referral := round(v_miles * v_settings.referral_reward_percent / 100,8);
    if v_referral > 0 then
      insert into public.ober_millas_ledger(passenger_user_id,ride_id,entry_type,miles,currency_code,currency_amount_minor,related_passenger_user_id,description)
      values(v_account.referred_by,new.id,'referral_earned',v_referral,new.currency_code,coalesce(new.final_fare_minor,new.estimated_fare_minor),new.customer_user_id,'Recompensa por viaje de pasajero referido')
      on conflict do nothing;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists ober_millas_accrue_after_ride_completion on public.ride_requests;
create trigger ober_millas_accrue_after_ride_completion
after update of status on public.ride_requests
for each row execute function public.ober_millas_accrue_completed_ride();

revoke all on function public.ober_millas_get_account() from public, anon;
revoke all on function public.ober_millas_apply_referral(text) from public, anon;
grant execute on function public.ober_millas_get_account() to authenticated;
grant execute on function public.ober_millas_apply_referral(text) to authenticated;

comment on table public.ober_millas_country_settings is 'Country-level Ober Millas controls. Redemption stays disabled until the complete driver-accepted settlement flow is deployed.';
comment on table public.ober_millas_ledger is 'Append-only passenger miles ledger; all balance changes are server-side.';

create or replace function public.ober_millas_admin_update_country(
  p_country_code char(2),
  p_currency_code text,
  p_program_enabled boolean,
  p_earning_enabled boolean,
  p_referrals_enabled boolean,
  p_redemption_enabled boolean,
  p_units_per_currency numeric,
  p_miles_per_currency_value numeric,
  p_referral_reward_percent numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not exists (
    select 1 from public.user_roles
    where user_id=v_user and role='super_admin'
  ) then
    raise exception 'Superadministrator access required' using errcode='42501';
  end if;
  if p_units_per_currency <= 0 or p_miles_per_currency_value <= 0
     or p_referral_reward_percent < 0 or p_referral_reward_percent > 100 then
    raise exception 'Invalid Ober Millas configuration' using errcode='22023';
  end if;
  insert into public.ober_millas_country_settings(
    country_code,currency_code,is_program_enabled,is_earning_enabled,is_referrals_enabled,
    is_redemption_enabled,units_per_currency,miles_per_currency_value,referral_reward_percent,updated_by,updated_at
  ) values (
    p_country_code,upper(trim(p_currency_code)),p_program_enabled,p_earning_enabled,p_referrals_enabled,
    p_redemption_enabled,p_units_per_currency,p_miles_per_currency_value,p_referral_reward_percent,v_user,now()
  )
  on conflict(country_code) do update set
    currency_code=excluded.currency_code,
    is_program_enabled=excluded.is_program_enabled,
    is_earning_enabled=excluded.is_earning_enabled,
    is_referrals_enabled=excluded.is_referrals_enabled,
    is_redemption_enabled=excluded.is_redemption_enabled,
    units_per_currency=excluded.units_per_currency,
    miles_per_currency_value=excluded.miles_per_currency_value,
    referral_reward_percent=excluded.referral_reward_percent,
    updated_by=v_user,
    updated_at=now();
  return jsonb_build_object('success',true);
end;
$$;
revoke all on function public.ober_millas_admin_update_country(char,text,boolean,boolean,boolean,boolean,numeric,numeric,numeric) from public,anon;
grant execute on function public.ober_millas_admin_update_country(char,text,boolean,boolean,boolean,boolean,numeric,numeric,numeric) to authenticated;
