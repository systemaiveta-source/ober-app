create or replace function public.ober_admin_set_market_commission(
  p_country_code character(2), p_service_code text, p_commission_bps integer
) returns public.platform_commissions
language plpgsql security definer set search_path = public, auth as $$
declare v_row public.platform_commissions;
begin
  if not public.ober_is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_country_code is null or p_service_code not in ('taxi','moto_taxi','delivery','package') or p_commission_bps < 0 or p_commission_bps > 5000 then
    raise exception 'Invalid country, service or commission rate' using errcode='22023';
  end if;
  insert into public.platform_commissions(country_code,service_code,commission_bps,minimum_commission_minor,is_active,updated_by,updated_at)
  values(p_country_code,p_service_code,p_commission_bps,0,true,auth.uid(),now())
  on conflict(country_code,service_code) do update set commission_bps=excluded.commission_bps,is_active=true,updated_by=auth.uid(),updated_at=now()
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function public.ober_admin_set_market_commission(character(2),text,integer) from public;
grant execute on function public.ober_admin_set_market_commission(character(2),text,integer) to authenticated;