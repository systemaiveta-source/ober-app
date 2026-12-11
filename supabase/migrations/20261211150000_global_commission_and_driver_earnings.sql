-- Global driver commission for every enabled country and every Ober service category.
create or replace function public.ober_admin_set_global_commission(p_commission_bps integer)
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_count integer;
begin
 if not public.ober_is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
 if p_commission_bps < 0 or p_commission_bps > 5000 then raise exception 'Commission must be between 0 and 50 percent' using errcode='22023'; end if;
 insert into public.platform_commissions(country_code,service_code,commission_bps,minimum_commission_minor,is_active,updated_by,updated_at)
 select c.code,s.service_code,p_commission_bps,0,true,auth.uid(),now()
 from public.countries c cross join (values ('taxi'),('moto_taxi'),('delivery'),('package')) s(service_code)
 where c.is_enabled=true
 on conflict(country_code,service_code) do update set commission_bps=excluded.commission_bps,minimum_commission_minor=0,is_active=true,updated_by=auth.uid(),updated_at=now();
 get diagnostics v_count=row_count;
 return jsonb_build_object('commission_bps',p_commission_bps,'countries',(select count(*) from public.countries where is_enabled),'services',4,'rows_updated',v_count,'is_global',true);
end; $$;
revoke all on function public.ober_admin_set_global_commission(integer) from public,anon;
grant execute on function public.ober_admin_set_global_commission(integer) to authenticated,service_role;

create or replace function public.ober_seed_global_commission_for_country()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_global_bps integer;
begin
 if new.is_enabled then
  select commission_bps into v_global_bps from public.platform_commissions where is_active=true order by updated_at desc limit 1;
  if v_global_bps is not null then
   insert into public.platform_commissions(country_code,service_code,commission_bps,minimum_commission_minor,is_active,updated_at)
   select new.code,s.service_code,v_global_bps,0,true,now() from (values ('taxi'),('moto_taxi'),('delivery'),('package')) s(service_code)
   on conflict(country_code,service_code) do update set commission_bps=excluded.commission_bps,minimum_commission_minor=0,is_active=true,updated_at=now();
  end if;
 end if;
 return new;
end; $$;
drop trigger if exists countries_seed_global_commission on public.countries;
create trigger countries_seed_global_commission after insert or update of is_enabled on public.countries for each row execute function public.ober_seed_global_commission_for_country();

-- Backfill enabled countries/categories with Nicaragua's current taxi commission (10%).
with global_rate as (select commission_bps from public.platform_commissions where country_code='NI' and service_code='taxi' and is_active=true limit 1)
insert into public.platform_commissions(country_code,service_code,commission_bps,minimum_commission_minor,is_active,updated_at)
select c.code,s.service_code,coalesce((select commission_bps from global_rate),1000),0,true,now()
from public.countries c cross join (values ('taxi'),('moto_taxi'),('delivery'),('package')) s(service_code)
where c.is_enabled=true
on conflict(country_code,service_code) do update set commission_bps=excluded.commission_bps,minimum_commission_minor=0,is_active=true,updated_at=now();

-- Assigned drivers can read only their own delivery-order earnings history.
drop policy if exists "assigned drivers read own delivery earnings" on public.external_delivery_orders;
create policy "assigned drivers read own delivery earnings"
on public.external_delivery_orders for select to authenticated
using (assigned_driver_user_id = (select auth.uid()));

-- The trigger function is internal; it must not be callable through the public RPC API.
revoke all on function public.ober_seed_global_commission_for_country() from public, anon, authenticated;
grant execute on function public.ober_seed_global_commission_for_country() to service_role;
