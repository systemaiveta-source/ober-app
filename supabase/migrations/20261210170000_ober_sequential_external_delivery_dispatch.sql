-- Sequential dispatch for WhatsShop external deliveries.
-- Offers are private to the assigned driver, nearest eligible drivers are
-- contacted one at a time, and the search closes after 60 seconds.

create table if not exists public.external_delivery_dispatch_offers (
  id uuid primary key default gen_random_uuid(),
  delivery_order_id uuid not null references public.external_delivery_orders(id) on delete cascade,
  driver_user_id uuid not null references public.driver_profiles(user_id) on delete cascade,
  offer_number integer not null,
  status text not null default 'pending' check (status in ('pending','accepted','declined','expired','cancelled')),
  distance_km numeric(8,3) not null,
  service_code text not null check (service_code in ('delivery','moto_taxi','taxi')),
  offered_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  unique(delivery_order_id,driver_user_id)
);
create index if not exists external_delivery_dispatch_offers_driver_pending_idx on public.external_delivery_dispatch_offers(driver_user_id,status,expires_at);
create index if not exists external_delivery_dispatch_offers_delivery_idx on public.external_delivery_dispatch_offers(delivery_order_id,status,offer_number);
alter table public.external_delivery_dispatch_offers enable row level security;
revoke all on public.external_delivery_dispatch_offers from anon,authenticated;
grant select,insert,update,delete on public.external_delivery_dispatch_offers to service_role;

create or replace function private.ober_offer_next_delivery_driver(p_delivery_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_order public.external_delivery_orders%rowtype; v_market public.market_settings%rowtype; v_candidate record; v_number integer; v_offer uuid; v_expiry timestamptz;
begin
 select * into v_order from public.external_delivery_orders where id=p_delivery_id for update;
 if not found or v_order.status<>'searching' or v_order.assigned_driver_user_id is not null then return jsonb_build_object('offered',false,'reason','delivery_not_dispatchable'); end if;
 update public.external_delivery_dispatch_offers set status='expired',responded_at=now()
  where delivery_order_id=p_delivery_id and status='pending' and expires_at<=now();
 if exists(select 1 from public.external_delivery_dispatch_offers where delivery_order_id=p_delivery_id and status='pending' and expires_at>now()) then return jsonb_build_object('offered',false,'reason','offer_still_active'); end if;
 if v_order.created_at+interval '1 minute'<=now() then
  update public.external_delivery_orders set status='no_driver',updated_at=now() where id=p_delivery_id and status='searching';
  insert into public.external_delivery_events(delivery_order_id,event_type,details) values(p_delivery_id,'no_driver',jsonb_build_object('reason','No driver accepted within one minute.'));
  return jsonb_build_object('offered',false,'reason','no_driver');
 end if;
 select * into v_market from public.market_settings where country_code=v_order.country_code and is_enabled=true;
 if not found or not (v_market.enabled_service_codes @> array['delivery']::text[]) then
  update public.external_delivery_orders set status='no_driver',updated_at=now() where id=p_delivery_id;
  insert into public.external_delivery_events(delivery_order_id,event_type,details) values(p_delivery_id,'no_driver',jsonb_build_object('reason','Delivery service disabled.'));
  return jsonb_build_object('offered',false,'reason','delivery_disabled');
 end if;
 select dp.user_id,dv.id vehicle_id,dv.service_code,
  6371.0088*2*asin(least(1,sqrt(
   power(sin(radians(v_order.pickup_latitude::double precision-dl.latitude::double precision)/2),2)+
   cos(radians(dl.latitude::double precision))*cos(radians(v_order.pickup_latitude::double precision))*
   power(sin(radians(v_order.pickup_longitude::double precision-dl.longitude::double precision)/2),2)
  ))) distance_km
 into v_candidate
 from public.driver_profiles dp
 join public.driver_live_locations dl on dl.driver_user_id=dp.user_id
 join public.driver_wallets dw on dw.driver_user_id=dp.user_id
 join public.driver_vehicles dv on dv.driver_user_id=dp.user_id
 where dp.country_code=v_order.country_code and dp.onboarding_status='approved' and dp.availability_status='available'
  and dp.suspended_at is null and dp.archived_at is null
  and dl.recorded_at>=now()-interval '90 seconds' and dl.recorded_at<=now()+interval '30 seconds'
  and dw.balance_minor>0 and dw.currency_code=v_order.currency_code
  and dv.service_code in ('delivery','moto_taxi','taxi') and v_market.enabled_service_codes @> array[dv.service_code]::text[]
  and dv.verification_status='approved' and dv.is_active=true
  and (dv.registration_country is null or dv.registration_country=v_order.country_code)
  and not exists(select 1 from public.ride_requests rr where rr.driver_user_id=dp.user_id and rr.status in ('accepted','driver_arriving','in_progress'))
  and not exists(select 1 from public.external_delivery_orders eo where eo.assigned_driver_user_id=dp.user_id and eo.status in ('accepted','at_pickup','picked_up','in_transit'))
  and not exists(select 1 from public.external_delivery_dispatch_offers ao where ao.driver_user_id=dp.user_id and ao.status='pending' and ao.expires_at>now())
  and not exists(select 1 from public.external_delivery_dispatch_offers old where old.delivery_order_id=p_delivery_id and old.driver_user_id=dp.user_id)
  and 6371.0088*2*asin(least(1,sqrt(
   power(sin(radians(v_order.pickup_latitude::double precision-dl.latitude::double precision)/2),2)+
   cos(radians(dl.latitude::double precision))*cos(radians(v_order.pickup_latitude::double precision))*
   power(sin(radians(v_order.pickup_longitude::double precision-dl.longitude::double precision)/2),2)
  )))<=least(100,greatest(1,coalesce(v_market.driver_dispatch_radius_km,25)))
 order by case dv.service_code when 'delivery' then 0 when 'moto_taxi' then 1 else 2 end,distance_km,dl.recorded_at desc,dp.created_at
 limit 1 for update of dp skip locked;
 if not found then return jsonb_build_object('offered',false,'reason','no_eligible_driver_yet'); end if;
 select coalesce(max(offer_number),0)+1 into v_number from public.external_delivery_dispatch_offers where delivery_order_id=p_delivery_id;
 v_expiry:=least(now()+interval '20 seconds',v_order.created_at+interval '1 minute');
 insert into public.external_delivery_dispatch_offers(delivery_order_id,driver_user_id,offer_number,status,distance_km,service_code,offered_at,expires_at)
 values(p_delivery_id,v_candidate.user_id,v_number,'pending',round(v_candidate.distance_km::numeric,3),v_candidate.service_code,now(),v_expiry) returning id into v_offer;
 insert into public.external_delivery_events(delivery_order_id,event_type,details)
 values(p_delivery_id,'driver_offered',jsonb_build_object('driver_user_id',v_candidate.user_id,'offer_number',v_number,'distance_km',round(v_candidate.distance_km::numeric,3),'service_code',v_candidate.service_code,'expires_at',v_expiry));
 return jsonb_build_object('offered',true,'offer_id',v_offer,'driver_user_id',v_candidate.user_id,'offer_number',v_number,'distance_km',round(v_candidate.distance_km::numeric,3),'service_code',v_candidate.service_code,'expires_at',v_expiry);
end;
$$;

create or replace function public.ober_dispatch_expired_delivery_offers()
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_id uuid; v_count integer:=0; v_offered integer:=0;
begin
 for v_id in select d.id from public.external_delivery_orders d
  where d.status='searching' and d.assigned_driver_user_id is null
   and not exists(select 1 from public.external_delivery_dispatch_offers o where o.delivery_order_id=d.id and o.status='pending' and o.expires_at>now())
  order by d.created_at limit 100
 loop
  if coalesce((private.ober_offer_next_delivery_driver(v_id)->>'offered')::boolean,false) then v_offered:=v_offered+1; end if;
  v_count:=v_count+1;
 end loop;
 return jsonb_build_object('processed',v_count,'next_offers',v_offered);
end;
$$;

create or replace function public.ober_respond_external_delivery_offer(p_delivery_id uuid,p_driver_user_id uuid,p_action text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_offer public.external_delivery_dispatch_offers%rowtype; v_result jsonb;
begin
 if p_action not in ('accept','decline') then raise exception 'Unsupported offer response.' using errcode='22023'; end if;
 select * into v_offer from public.external_delivery_dispatch_offers where delivery_order_id=p_delivery_id and driver_user_id=p_driver_user_id for update;
 if not found or v_offer.status<>'pending' or v_offer.expires_at<=now() then raise exception 'Delivery offer expired or is no longer available.' using errcode='40001'; end if;
 if p_action='decline' then
  update public.external_delivery_dispatch_offers set status='declined',responded_at=now() where id=v_offer.id;
  insert into public.external_delivery_events(delivery_order_id,actor_driver_user_id,event_type,details) values(p_delivery_id,p_driver_user_id,'driver_declined',jsonb_build_object('offer_number',v_offer.offer_number));
  v_result:=private.ober_offer_next_delivery_driver(p_delivery_id);
  return jsonb_build_object('declined',true,'next_offer',v_result);
 end if;
 v_result:=public.ober_accept_external_delivery(p_delivery_id,p_driver_user_id);
 update public.external_delivery_dispatch_offers set status='accepted',responded_at=now() where id=v_offer.id;
 update public.external_delivery_dispatch_offers set status='cancelled',responded_at=now() where delivery_order_id=p_delivery_id and id<>v_offer.id and status='pending';
 return v_result;
end;
$$;

create or replace function public.ober_restart_external_delivery_dispatch(p_delivery_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_order public.external_delivery_orders%rowtype; v_result jsonb;
begin
 select * into v_order from public.external_delivery_orders where id=p_delivery_id for update;
 if not found then raise exception 'Delivery not found.' using errcode='P0002'; end if;
 if v_order.status<>'no_driver' then return jsonb_build_object('restarted',false,'status',v_order.status); end if;
 delete from public.external_delivery_dispatch_offers where delivery_order_id=p_delivery_id;
 update public.external_delivery_orders set status='searching',assigned_driver_user_id=null,assigned_vehicle_id=null,accepted_at=null,updated_at=now(),created_at=now() where id=p_delivery_id;
 insert into public.external_delivery_events(delivery_order_id,event_type,details) values(p_delivery_id,'dispatch_restarted',jsonb_build_object('source','merchant_retry'));
 v_result:=private.ober_offer_next_delivery_driver(p_delivery_id);
 return jsonb_build_object('restarted',true,'dispatch',v_result);
end;
$$;

create or replace function public.ober_enqueue_initial_delivery_event()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 insert into public.external_delivery_events(delivery_order_id,event_type,details) values(new.id,'delivery_created',jsonb_build_object('source','partner_api'));
 perform private.ober_offer_next_delivery_driver(new.id);
 return new;
end;
$$;

create or replace function public.ober_notify_delivery_offer_push()
returns trigger language plpgsql security definer set search_path=''
as $$
declare v_token text;
begin
 if new.status='pending' then
  select decrypted_secret into v_token from vault.decrypted_secrets where name='ober_push_webhook_token' limit 1;
  if v_token is not null then perform net.http_post(url:='https://xttnnyykvhbajfkqjuxx.supabase.co/functions/v1/send-push',
   headers:=jsonb_build_object('Content-Type','application/json','x-ober-hook-token',v_token),
   body:=jsonb_build_object('delivery_id',new.delivery_order_id,'event','delivery_offer','actor_user_id',null),timeout_milliseconds:=5000); end if;
 end if; return new;
end;
$$;
create or replace function public.ober_notify_delivery_declined_push()
returns trigger language plpgsql security definer set search_path=''
as $$
declare v_token text;
begin
 if new.status='declined' and old.status is distinct from new.status then
  select decrypted_secret into v_token from vault.decrypted_secrets where name='ober_push_webhook_token' limit 1;
  if v_token is not null then perform net.http_post(url:='https://xttnnyykvhbajfkqjuxx.supabase.co/functions/v1/send-push',
   headers:=jsonb_build_object('Content-Type','application/json','x-ober-hook-token',v_token),
   body:=jsonb_build_object('delivery_id',new.delivery_order_id,'event','delivery_declined','actor_user_id',null),timeout_milliseconds:=5000); end if;
 end if; return new;
end;
$$;
create or replace function public.ober_notify_delivery_no_driver_push()
returns trigger language plpgsql security definer set search_path=''
as $$
declare v_token text;
begin
 if new.status='no_driver' and old.status is distinct from new.status then
  select decrypted_secret into v_token from vault.decrypted_secrets where name='ober_push_webhook_token' limit 1;
  if v_token is not null then perform net.http_post(url:='https://xttnnyykvhbajfkqjuxx.supabase.co/functions/v1/send-push',
   headers:=jsonb_build_object('Content-Type','application/json','x-ober-hook-token',v_token),
   body:=jsonb_build_object('delivery_id',new.id,'event','delivery_no_driver','actor_user_id',null),timeout_milliseconds:=5000); end if;
 end if; return new;
end;
$$;

drop trigger if exists ober_delivery_offer_push on public.external_delivery_dispatch_offers;
create trigger ober_delivery_offer_push after insert on public.external_delivery_dispatch_offers for each row execute function public.ober_notify_delivery_offer_push();
drop trigger if exists ober_delivery_declined_push on public.external_delivery_dispatch_offers;
create trigger ober_delivery_declined_push after update of status on public.external_delivery_dispatch_offers for each row execute function public.ober_notify_delivery_declined_push();
drop trigger if exists ober_delivery_no_driver_push on public.external_delivery_orders;
create trigger ober_delivery_no_driver_push after update of status on public.external_delivery_orders for each row execute function public.ober_notify_delivery_no_driver_push();

revoke all on function private.ober_offer_next_delivery_driver(uuid) from public,anon,authenticated;
revoke all on function public.ober_dispatch_expired_delivery_offers() from public,anon,authenticated;
revoke all on function public.ober_respond_external_delivery_offer(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.ober_restart_external_delivery_dispatch(uuid) from public,anon,authenticated;
grant execute on function public.ober_dispatch_expired_delivery_offers() to service_role;
grant execute on function public.ober_respond_external_delivery_offer(uuid,uuid,text) to service_role;
grant execute on function public.ober_restart_external_delivery_dispatch(uuid) to service_role;

do $schedule$
declare v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname='ober-external-delivery-dispatch' limit 1;
  if v_job_id is not null then perform cron.unschedule(v_job_id); end if;
  perform cron.schedule('ober-external-delivery-dispatch','10 seconds','select public.ober_dispatch_expired_delivery_offers();');
end;
$schedule$;
