alter table public.taxi_category_commissions enable row level security;
grant select on public.taxi_category_commissions to authenticated;

drop policy if exists taxi_category_commissions_admin_read on public.taxi_category_commissions;
create policy taxi_category_commissions_admin_read
on public.taxi_category_commissions
for select to authenticated
using (
  exists (
    select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and (
        ur.role in ('super_admin','finance_admin')
        or (ur.role = 'country_admin' and ur.country_code = taxi_category_commissions.country_code)
      )
  )
);

create or replace function public.ober_admin_set_taxi_category_commission(
  p_country_code character(2),
  p_vehicle_category text,
  p_commission_bps integer,
  p_minimum_commission_minor bigint default 0
) returns public.taxi_category_commissions
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row public.taxi_category_commissions;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_vehicle_category not in ('economico','estandar','comfort','xl','premium')
     or p_commission_bps not between 0 and 5000
     or coalesce(p_minimum_commission_minor,0) < 0 then
    raise exception 'Invalid Taxi category commission values' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid()
      and (
        ur.role in ('super_admin','finance_admin')
        or (ur.role = 'country_admin' and ur.country_code = p_country_code)
      )
  ) then
    raise exception 'Administrator scope does not include this country' using errcode = '42501';
  end if;
  insert into public.taxi_category_commissions(country_code,vehicle_category,commission_bps,minimum_commission_minor,is_active,updated_by,updated_at)
  values(p_country_code,p_vehicle_category,p_commission_bps,coalesce(p_minimum_commission_minor,0),true,auth.uid(),now())
  on conflict(country_code,vehicle_category) do update
    set commission_bps=excluded.commission_bps,
        minimum_commission_minor=excluded.minimum_commission_minor,
        is_active=true,updated_by=auth.uid(),updated_at=now()
  returning * into v_row;
  return v_row;
end
$function$;

revoke all on function public.ober_admin_set_taxi_category_commission(character(2),text,integer,bigint) from public, anon;
grant execute on function public.ober_admin_set_taxi_category_commission(character(2),text,integer,bigint) to authenticated;
