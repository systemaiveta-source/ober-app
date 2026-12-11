-- Retry no-driver transfer requests with cash without consuming a new fare quote.
-- Keep dispatch attempts separate so previously contacted drivers can be offered again.
alter table public.ride_requests
  add column if not exists dispatch_attempt integer not null default 1
  check (dispatch_attempt >= 1);
alter table public.ride_dispatch_offers
  add column if not exists dispatch_attempt integer not null default 1
  check (dispatch_attempt >= 1);

-- One commission ledger entry per completed ride, even if a completion is retried.
create unique index if not exists wallet_transactions_one_commission_per_ride_idx
  on public.wallet_transactions (ride_id)
  where type = 'commission' and ride_id is not null;

CREATE OR REPLACE FUNCTION private.ober_offer_next_driver(p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
     and dispatch_attempt = v_ride.dispatch_attempt
     and status = 'pending'
     and expires_at <= now();

  if exists (
    select 1 from public.ride_dispatch_offers
    where ride_id = p_ride_id
      and dispatch_attempt = v_ride.dispatch_attempt
      and status = 'pending'
      and expires_at > now()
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
    and dp.suspended_at is null
    and dp.country_code = v_ride.country_code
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
    and (
      v_ride.payment_method <> 'bank_transfer'
      or exists (
        select 1
        from public.driver_payment_methods dpm
        where dpm.driver_user_id = dp.user_id
          and dpm.is_active = true
          and dpm.payment_type in ('bank', 'mobile_wallet')
      )
    )
    and not exists (
      select 1 from public.ride_requests active_ride
      where active_ride.driver_user_id = dp.user_id
        and active_ride.status in ('accepted','driver_arriving','in_progress')
    )
    and not exists (
      select 1 from public.ride_dispatch_offers previous_offer
      where previous_offer.ride_id = p_ride_id
        and previous_offer.dispatch_attempt = v_ride.dispatch_attempt
        and previous_offer.driver_user_id = dp.user_id
    )
    and not exists (
      select 1 from public.ride_dispatch_offers active_offer
      where active_offer.driver_user_id = dp.user_id
        and active_offer.status = 'pending'
        and active_offer.expires_at > now()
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
    (ride_id, driver_user_id, offer_number, dispatch_attempt, status, distance_km, offered_at, expires_at)
  values
    (p_ride_id, v_candidate.user_id, v_offer_number, v_ride.dispatch_attempt, 'pending',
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
    'dispatch_attempt', v_ride.dispatch_attempt,
    'distance_km', round(v_candidate.distance_km::numeric, 3),
    'expires_at', now() + interval '30 seconds'
  );
end;
$function$

CREATE OR REPLACE FUNCTION public.ober_retry_no_driver_ride(p_actor_user_id uuid, p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ride public.ride_requests%rowtype;
  v_dispatch jsonb;
begin
  if p_actor_user_id is null
     or (auth.uid() is distinct from p_actor_user_id
         and coalesce(auth.jwt() ->> 'role', '') <> 'service_role') then
    raise exception 'Not authorized to retry this ride' using errcode = '42501';
  end if;

  select * into v_ride
  from public.ride_requests
  where id = p_ride_id
    and customer_user_id = p_actor_user_id
  for update;

  if not found then
    raise exception 'Ride not found' using errcode = 'P0002';
  end if;
  if v_ride.status <> 'no_driver'
     or v_ride.driver_user_id is not null
     or v_ride.payment_method <> 'bank_transfer'
     or v_ride.payment_status <> 'unpaid' then
    raise exception 'This ride cannot be retried with another payment method' using errcode = '22023';
  end if;

  update public.ride_dispatch_offers
     set status = 'cancelled', responded_at = now()
   where ride_id = p_ride_id
     and dispatch_attempt = v_ride.dispatch_attempt
     and status = 'pending';

  update public.ride_requests
     set payment_method = 'cash',
         payment_method_id = null,
         payment_status = 'unpaid',
         payment_proof_path = null,
         payment_submitted_at = null,
         payment_reviewed_at = null,
         payment_reviewed_by = null,
         payment_review_note = null,
         status = 'requested',
         dispatch_attempt = dispatch_attempt + 1,
         updated_at = now()
   where id = p_ride_id
   returning * into v_ride;

  insert into public.ride_status_events
    (ride_id, actor_user_id, previous_status, new_status, note)
  values
    (p_ride_id, p_actor_user_id, 'no_driver', 'requested',
     'Customer changed payment method to cash; same fare and route retained for a new dispatch attempt.');

  v_dispatch := private.ober_offer_next_driver(p_ride_id);
  return jsonb_build_object(
    'ride_id', p_ride_id,
    'status', (select status from public.ride_requests where id = p_ride_id),
    'payment_method', 'cash',
    'dispatch_attempt', v_ride.dispatch_attempt,
    'dispatch', v_dispatch
  );
end;
$function$

revoke all on function public.ober_retry_no_driver_ride(uuid, uuid) from public, anon;
grant execute on function public.ober_retry_no_driver_ride(uuid, uuid) to authenticated, service_role;
CREATE OR REPLACE FUNCTION public.ober_debit_trip_commission()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_rate public.platform_commissions%rowtype;
  v_balance public.driver_wallets%rowtype;
  v_base bigint;
  v_fee bigint;
  v_transaction_id uuid;
begin
  if new.status = 'completed' and old.status <> 'completed' and new.driver_user_id is not null then
    if exists (
      select 1 from public.wallet_transactions
      where ride_id = new.id and type = 'commission'
    ) then
      return new;
    end if;

    select * into v_rate
    from public.platform_commissions
    where country_code = new.country_code
      and service_code = new.service_code
      and is_active = true;

    if not found then
      raise exception 'Platform commission is not configured for this market and service'
        using errcode = '22023';
    end if;

    v_base := coalesce(new.final_fare_minor, new.estimated_fare_minor, 0);
    v_fee := greatest(
      v_rate.minimum_commission_minor,
      ceil((v_base::numeric * v_rate.commission_bps::numeric) / 10000)::bigint
    );

    select * into v_balance
    from public.driver_wallets
    where driver_user_id = new.driver_user_id
    for update;

    if not found
       or v_balance.currency_code <> new.currency_code
       or v_balance.balance_minor < v_fee then
      raise exception 'Insufficient OBER wallet balance or currency mismatch. Recharge to continue.'
        using errcode = '23514';
    end if;

    if v_fee > 0 then
      insert into public.wallet_transactions
        (driver_user_id, ride_id, type, amount_minor, currency_code, status, description)
      values
        (new.driver_user_id, new.id, 'commission', v_fee, v_balance.currency_code, 'posted',
         'Comisión OBER por viaje completado (' || (v_rate.commission_bps::numeric / 100)::text || '%)')
      on conflict (ride_id) where type = 'commission' and ride_id is not null
      do nothing
      returning id into v_transaction_id;

      if v_transaction_id is not null then
        update public.driver_wallets
           set balance_minor = balance_minor - v_fee,
               updated_at = now()
         where driver_user_id = new.driver_user_id;
      end if;
    end if;
  end if;
  return new;
end;
$function$

