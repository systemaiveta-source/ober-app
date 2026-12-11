-- Configurable one-time driver welcome credit and reliable commission updates.
create table if not exists public.driver_signup_promotions (
  country_code char(2) primary key references public.countries(code),
  enabled boolean not null default true,
  amount_minor bigint not null default 30000 check (amount_minor >= 0),
  currency_code text not null default 'NIO' references public.currencies(code),
  banner_title text not null default '¡Recibe C$300 de saldo promocional!',
  banner_body text not null default 'Al aprobar tu registro, OBER acreditará este bono una sola vez en tu billetera. Úsalo para pagar comisiones; al agotarlo, realiza una recarga para continuar operando.',
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
alter table public.driver_signup_promotions enable row level security;
grant select on public.driver_signup_promotions to authenticated,anon;
drop policy if exists "authenticated read driver signup promotion" on public.driver_signup_promotions;
create policy "authenticated read driver signup promotion" on public.driver_signup_promotions for select to authenticated using (true);
drop policy if exists "public read driver signup promotion" on public.driver_signup_promotions;
create policy "public read driver signup promotion" on public.driver_signup_promotions for select to anon using (true);
drop policy if exists "admins manage driver signup promotion" on public.driver_signup_promotions;
create policy "admins manage driver signup promotion" on public.driver_signup_promotions for all to authenticated using (public.ober_is_admin()) with check (public.ober_is_admin());
insert into public.driver_signup_promotions(country_code,enabled,amount_minor,currency_code)
values ('NI',true,30000,'NIO') on conflict(country_code) do nothing;

alter table public.wallet_transactions drop constraint if exists wallet_transactions_type_check;
alter table public.wallet_transactions add constraint wallet_transactions_type_check
  check (type in ('topup','commission','adjustment','refund','promotion'));
create unique index if not exists wallet_transactions_one_signup_promotion_per_driver
  on public.wallet_transactions(driver_user_id) where type='promotion';

create or replace function public.ober_admin_update_signup_promotion(
  p_country_code text,p_enabled boolean,p_amount_minor bigint,p_currency_code text,p_banner_title text,p_banner_body text
) returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_row public.driver_signup_promotions%rowtype;
begin
  if not public.ober_is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_country_code !~ '^[A-Z]{2}$' or p_amount_minor < 0
     or length(trim(coalesce(p_banner_title,''))) not between 3 and 120
     or length(trim(coalesce(p_banner_body,''))) not between 10 and 600 then
    raise exception 'Invalid promotion settings' using errcode='22023';
  end if;
  insert into public.driver_signup_promotions(country_code,enabled,amount_minor,currency_code,banner_title,banner_body,updated_by,updated_at)
  values(p_country_code,p_enabled,p_amount_minor,upper(p_currency_code),trim(p_banner_title),trim(p_banner_body),auth.uid(),now())
  on conflict(country_code) do update set enabled=excluded.enabled,amount_minor=excluded.amount_minor,
    currency_code=excluded.currency_code,banner_title=excluded.banner_title,banner_body=excluded.banner_body,
    updated_by=auth.uid(),updated_at=now()
  returning * into v_row;
  return to_jsonb(v_row);
end; $$;
revoke all on function public.ober_admin_update_signup_promotion(text,boolean,bigint,text,text,text) from public,anon;
grant execute on function public.ober_admin_update_signup_promotion(text,boolean,bigint,text,text,text) to authenticated;

create or replace function public.ober_credit_driver_signup_promotion()
returns trigger language plpgsql security definer set search_path=public,auth as $$
declare v_profile public.driver_profiles%rowtype; v_promo public.driver_signup_promotions%rowtype; v_inserted uuid;
begin
  if new.status='approved' and old.status is distinct from 'approved' then
    select * into v_profile from public.driver_profiles where user_id=new.user_id;
    if not found or v_profile.onboarding_status <> 'approved' then return new; end if;
    select * into v_promo from public.driver_signup_promotions where country_code=new.country_code and enabled=true;
    if not found or v_promo.amount_minor <= 0 then return new; end if;
    insert into public.wallet_transactions(driver_user_id,type,amount_minor,currency_code,status,reference,description)
    values(new.user_id,'promotion',v_promo.amount_minor,v_promo.currency_code,'posted',
      'driver-signup-promotion:'||new.country_code,coalesce(v_promo.banner_title,'Bono promocional de bienvenida'))
    on conflict (driver_user_id) where type='promotion' do nothing returning id into v_inserted;
    if v_inserted is not null then
      insert into public.driver_wallets(driver_user_id,currency_code,balance_minor)
      values(new.user_id,v_promo.currency_code,v_promo.amount_minor)
      on conflict(driver_user_id) do update set balance_minor=public.driver_wallets.balance_minor+excluded.balance_minor,updated_at=now()
      where public.driver_wallets.currency_code=excluded.currency_code;
      if not found then raise exception 'Wallet currency mismatch; promotion was not credited' using errcode='22023'; end if;
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists ober_credit_driver_signup_promotion on public.driver_profiles;
drop trigger if exists ober_credit_driver_signup_promotion on public.driver_applications;
create trigger ober_credit_driver_signup_promotion after update of status on public.driver_applications
for each row execute function public.ober_credit_driver_signup_promotion();

drop function if exists public.ober_admin_upsert_commission(char(2),text,integer,bigint);
create or replace function public.ober_admin_upsert_commission(
  p_country_code text,p_service_code text,p_commission_bps integer,p_minimum_commission_minor bigint default 0
) returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_row public.platform_commissions%rowtype;
begin
  if not public.ober_is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_country_code !~ '^[A-Z]{2}$' or p_service_code not in ('taxi','moto_taxi','delivery','package')
     or p_commission_bps < 0 or p_commission_bps > 5000 or p_minimum_commission_minor < 0 then
    raise exception 'Invalid commission values' using errcode='22023';
  end if;
  insert into public.platform_commissions(country_code,service_code,commission_bps,minimum_commission_minor,is_active,updated_by,updated_at)
  values(p_country_code,p_service_code,p_commission_bps,p_minimum_commission_minor,true,auth.uid(),now())
  on conflict(country_code,service_code) do update set commission_bps=excluded.commission_bps,
    minimum_commission_minor=excluded.minimum_commission_minor,is_active=true,updated_by=auth.uid(),updated_at=now()
  returning * into v_row;
  return to_jsonb(v_row);
end; $$;
revoke all on function public.ober_admin_upsert_commission(text,text,integer,bigint) from public,anon;
grant execute on function public.ober_admin_upsert_commission(text,text,integer,bigint) to authenticated;
