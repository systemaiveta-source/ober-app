with expected as (
 select r.id ride_id,r.driver_user_id,r.currency_code,
  greatest(coalesce(pc.minimum_commission_minor,0)*100,
   ceil(coalesce(r.final_fare_minor,r.estimated_fare_minor,0)::numeric*pc.commission_bps::numeric*100/
    (power(10::numeric,coalesce(r.currency_exponent,2))*10000))::bigint) expected_cents
 from public.ride_requests r join public.platform_commissions pc
  on pc.country_code=r.country_code and pc.service_code=r.service_code and pc.is_active=true
 where r.status='completed' and r.driver_user_id is not null
), actual as (
 select ride_id,sum(amount_minor)::bigint actual_cents from public.wallet_transactions
 where status='posted' and (type='commission' or (type='adjustment' and description ilike '%comisión%')) and ride_id is not null
 group by ride_id
), deltas as (
 select e.*,greatest(e.expected_cents-coalesce(a.actual_cents,0),0)::bigint delta_cents
 from expected e left join actual a using(ride_id)
), inserted as (
 insert into public.wallet_transactions(driver_user_id,ride_id,type,amount_minor,currency_code,status,description)
 select driver_user_id,ride_id,'adjustment',delta_cents,currency_code,'posted',
  'Ajuste de comisión histórica: diferencia para completar la comisión real del viaje según la tarifa vigente al momento de la corrección'
 from deltas where delta_cents>0 on conflict(ride_id,type) do nothing
 returning driver_user_id,currency_code,amount_minor
), wallet_updates as (
 select driver_user_id,currency_code,sum(amount_minor)::bigint debit_cents from inserted group by driver_user_id,currency_code
)
update public.driver_wallets w set balance_minor=w.balance_minor-u.debit_cents,updated_at=now()
from wallet_updates u where w.driver_user_id=u.driver_user_id and w.currency_code=u.currency_code;