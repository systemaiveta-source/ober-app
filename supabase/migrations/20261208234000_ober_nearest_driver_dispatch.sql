-- OBER: sequential nearest-driver offers with a strict one-driver-at-a-time dispatch queue.
create table public.ride_dispatch_offers (
  id uuid primary key default gen_random_uuid(),
  ride_id uuid not null references public.ride_requests(id) on delete cascade,
  driver_user_id uuid not null references auth.users(id) on delete cascade,
  offer_number integer not null check (offer_number > 0),
  status text not null default 'pending'
    check (status in ('pending','accepted','declined','expired','cancelled')),
  distance_km numeric(10,3) not null check (distance_km >= 0),
  offered_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  unique (ride_id, driver_user_id),
  unique (ride_id, offer_number),
  check (expires_at > offered_at)
);

create unique index ride_dispatch_one_pending_offer_per_ride
  on public.ride_dispatch_offers(ride_id) where status = 'pending';
create index ride_dispatch_driver_pending_idx
  on public.ride_dispatch_offers(driver_user_id, expires_at)
  where status = 'pending';
create index ride_dispatch_ride_history_idx
  on public.ride_dispatch_offers(ride_id, offer_number desc);

alter table public.ride_dispatch_offers enable row level security;
revoke all on public.ride_dispatch_offers from anon, authenticated;
grant all on public.ride_dispatch_offers to service_role;

create or replace function private.ober_offer_next_driver(p_ride_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ride public.ride_requests%rowtype;
  v_radius numeric(6,2);
  v_candidate record;
  v_offer_number integer;
  v_offer_id uuid;
  v_previous_status text;
begin
  select * into v_ride
  from public.ride_requests
  where id = p_ride_id
  for update;

  if not found or v_ride.driver_user_id is not null
     or v_ride.status not in ('requested','searching') then
    return jsonb_build_object('offered', false, 'reason', 'ride_not_dispatchable');
  end if;

  update public.ride_dispatch_offers
     set status = 'expired', responded_at = now()
   where ride_id = p_ride_id
     and status = 'pending'
     and expires_at <= now();

  if exists (
    select 1 from public.ride_dispatch_offers
    where ride_id = p_ride_id and status = 'pending' and expires_at > now()
  ) then
    return jsonb_build_object('offered', false, 'reason', 'offer_still_active');
  end if;

  select coalesce(ms.driver_dispatch_radius_km, 25)
    into v_radius
  from public.market_settings ms
  where ms.country_code = v_ride.country_code and ms.is_enabled = true;
  v_radius := least(100, greatest(1, coalesce(v_radius, 25)));

  select dp.user_id,
         6371.0088 * 2 * asin(least(1, sqrt(
           power(sin(radians(v_ride.pickup_latitude - dl.latitude) / 2), 2) +
           cos(radians(dl.latitude)) * cos(radians(v_ride.pickup_latitude)) *
           power(sin(radians(v_ride.pickup_longitude - dl.longitude) / 2), 2)
         ))) as distance_km
    into v_candidate
  from public.driver_profiles dp
  join public.driver_live_locations dl on dl.driver_user_id = dp.user_id
  join public.driver_wallets dw on dw.driver_user_id = dp.user_id
  join public.platform_commissions pc
    on pc.country_code = v_ride.country_code
   and pc.service_code = v_ride.service_code
   and pc.is_active = true
  where dp.onboarding_status = 'approved'
    and dp.availability_status = 'available'
    and dp.archived_at is null
    and dp.country_code = v_ride.country_code
    and (dp.city_id is null or v_ride.city_id is null or dp.city_id = v_ride.city_id)
    and dl.recorded_at >= now() - interval '90 seconds'
    and dw.currency_code = v_ride.currency_code
    and dw.balance_minor >= greatest(
      ceil((coalesce(v_ride.estimated_fare_minor, 0)::numeric * pc.commission_bps) / 10000)::bigint,
      pc.minimum_commission_minor
    )
    and exists (
      select 1 from public.driver_vehicles dv
      where dv.driver_user_id = dp.user_id
        and dv.service_code = v_ride.service_code
        and dv.verification_status = 'approved'
        and dv.is_active = true
        and (dv.registration_country is null or dv.registration_country = v_ride.country_code)
    )
    and not exists (
      select 1 from public.ride_requests active_ride
      where active_ride.driver_user_id = dp.user_id
        and active_ride.status in ('accepted','driver_arriving','in_progress')
    )
    and not exists (
      select 1 from public.ride_dispatch_offers previous_offer
      where previous_offer.ride_id = p_ride_id
        and previous_offer.driver_user_id = dp.user_id
    )
    and 6371.0088 * 2 * asin(least(1, sqrt(
      power(sin(radians(v_ride.pickup_latitude - dl.latitude) / 2), 2) +
      cos(radians(dl.latitude)) * cos(radians(v_ride.pickup_latitude)) *
      power(sin(radians(v_ride.pickup_longitude - dl.longitude) / 2), 2)
    ))) <= v_radius
  order by distance_km asc, dl.recorded_at desc, dp.created_at asc
  limit 1
  for update of dp skip locked;

  if not found then
    v_previous_status := v_ride.status;
    update public.ride_requests
       set status = 'no_driver', updated_at = now()
     where id = p_ride_id and status <> 'no_driver';
    if v_previous_status <> 'no_driver' then
      insert into public.ride_status_events
        (ride_id, actor_user_id, previous_status, new_status, note)
      values
        (p_ride_id, null, v_previous_status, 'no_driver',
         'No eligible nearby driver was available for the sequential dispatch offer.');
    end if;
    return jsonb_build_object('offered', false, 'reason', 'no_driver');
  end if;

  select coalesce(max(offer_number), 0) + 1
    into v_offer_number
  from public.ride_dispatch_offers
  where ride_id = p_ride_id;

  insert into public.ride_dispatch_offers
    (ride_id, driver_user_id, offer_number, status, distance_km, offered_at, expires_at)
  values
    (p_ride_id, v_candidate.user_id, v_offer_number, 'pending',
     round(v_candidate.distance_km::numeric, 3), now(), now() + interval '30 seconds')
  returning id into v_offer_id;

  v_previous_status := v_ride.status;
  update public.ride_requests
     set status = 'searching', updated_at = now()
   where id = p_ride_id and status <> 'searching';

  insert into public.ride_status_events
    (ride_id, actor_user_id, previous_status, new_status, note)
  values
    (p_ride_id, null, v_previous_status, 'searching',
     'Sequential offer #' || v_offer_number || ' sent to the closest eligible driver.');

  return jsonb_build_object(
    'offered', true,
    'offer_id', v_offer_id,
    'driver_user_id', v_candidate.user_id,
    'offer_number', v_offer_number,
    'distance_km', round(v_candidate.distance_km::numeric, 3),
    'expires_at', now() + interval '30 seconds'
  );
end;
$function$;

revoke all on function private.ober_offer_next_driver(uuid) from public, anon, authenticated;

create or replace function private.ober_dispatch_new_ride()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.fare_quote_id is not null and new.status = 'requested' then
    perform private.ober_offer_next_driver(new.id);
  end if;
  return new;
end;
$function$;

revoke all on function private.ober_dispatch_new_ride() from public, anon, authenticated;

drop trigger if exists ober_dispatch_new_ride on public.ride_requests;
create trigger ober_dispatch_new_ride
after insert on public.ride_requests
for each row execute function private.ober_dispatch_new_ride();

create or replace function public.ober_dispatch_expired_ride_offers()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ride_id uuid;
  v_processed integer := 0;
begin
  for v_ride_id in
    select distinct o.ride_id
    from public.ride_dispatch_offers o
    join public.ride_requests r on r.id = o.ride_id
    where o.status = 'pending'
      and o.expires_at <= now()
      and r.status = 'searching'
      and r.driver_user_id is null
    order by o.ride_id
    limit 100
  loop
    perform private.ober_offer_next_driver(v_ride_id);
    v_processed := v_processed + 1;
  end loop;
  return jsonb_build_object('processed', v_processed);
end;
$function$;

revoke all on function public.ober_dispatch_expired_ride_offers() from public, anon, authenticated;
grant execute on function public.ober_dispatch_expired_ride_offers() to service_role;

create or replace function private.respond_ober_ride_offer(
  p_actor_user_id uuid,
  p_ride_id uuid,
  p_action text,
  p_vehicle_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_offer public.ride_dispatch_offers%rowtype;
  v_result jsonb;
  v_ride public.ride_requests%rowtype;
begin
  if p_action = 'decline' then
    update public.ride_dispatch_offers
       set status = 'declined', responded_at = now()
     where ride_id = p_ride_id
       and driver_user_id = p_actor_user_id
       and status = 'pending'
       and expires_at > now()
    returning * into v_offer;

    if not found then
      raise exception 'This driver offer has expired or is no longer available.' using errcode = '40001';
    end if;

    perform private.ober_offer_next_driver(p_ride_id);
    return jsonb_build_object(
      'ride_id', p_ride_id,
      'status', 'declined',
      'next_driver_search_started', true
    );
  end if;

  if p_action = 'accept' then
    select * into v_offer
    from public.ride_dispatch_offers
    where ride_id = p_ride_id
      and driver_user_id = p_actor_user_id
      and status = 'pending'
      and expires_at > now()
    for update;

    if not found then
      raise exception 'This driver offer has expired or is no longer available.' using errcode = '40001';
    end if;

    v_result := private.transition_ober_ride(
      p_actor_user_id, p_ride_id, p_action, p_vehicle_id
    );

    update public.ride_dispatch_offers
       set status = 'accepted', responded_at = now()
     where id = v_offer.id;

    update public.ride_dispatch_offers
       set status = 'cancelled', responded_at = now()
     where ride_id = p_ride_id
       and id <> v_offer.id
       and status = 'pending';

    return v_result;
  end if;

  if p_action = 'cancel' then
    select * into v_ride
    from public.ride_requests
    where id = p_ride_id and customer_user_id = p_actor_user_id
    for update;

    if found and v_ride.status = 'no_driver' then
      update public.ride_requests
         set status = 'cancelled', cancelled_at = now(), updated_at = now()
       where id = p_ride_id;
      insert into public.ride_status_events
        (ride_id, actor_user_id, previous_status, new_status, note)
      values (p_ride_id, p_actor_user_id, 'no_driver', 'cancelled', 'customer_cancelled');
      return jsonb_build_object('ride_id', p_ride_id, 'previous_status', 'no_driver', 'status', 'cancelled');
    end if;
  end if;

  return private.transition_ober_ride(
    p_actor_user_id, p_ride_id, p_action, p_vehicle_id
  );
end;
$function$;

revoke all on function private.respond_ober_ride_offer(uuid,uuid,text,uuid) from public, anon, authenticated;

create or replace function public.transition_ober_ride(
  p_actor_user_id uuid,
  p_ride_id uuid,
  p_action text,
  p_vehicle_id uuid default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select private.respond_ober_ride_offer(
    p_actor_user_id, p_ride_id, p_action, p_vehicle_id
  );
$function$;

revoke all on function public.transition_ober_ride(uuid,uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.transition_ober_ride(uuid,uuid,text,uuid) to service_role;
