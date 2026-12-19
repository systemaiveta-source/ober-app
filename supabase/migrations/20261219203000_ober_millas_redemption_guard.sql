-- Keep passenger-miles redemption disabled until the full ride reservation,
-- cancellation refund, and driver settlement workflow is deployed and verified.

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
  if coalesce(p_redemption_enabled,false) then
    raise exception 'El pago con millas sigue bloqueado hasta desplegar y verificar la reserva, devolución y liquidación al conductor.' using errcode='22023';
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
    false,p_units_per_currency,p_miles_per_currency_value,p_referral_reward_percent,v_user,now()
  )
  on conflict(country_code) do update set
    currency_code=excluded.currency_code,
    is_program_enabled=excluded.is_program_enabled,
    is_earning_enabled=excluded.is_earning_enabled,
    is_referrals_enabled=excluded.is_referrals_enabled,
    is_redemption_enabled=false,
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
update public.ober_millas_country_settings set is_redemption_enabled=false where is_redemption_enabled=true;
