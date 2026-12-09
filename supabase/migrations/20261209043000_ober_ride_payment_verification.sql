-- Ride payment verification: cash closes immediately; bank transfers require driver approval.
alter table public.ride_requests
  add column if not exists payment_method text not null default 'cash',
  add column if not exists payment_status text not null default 'unpaid',
  add column if not exists payment_proof_path text,
  add column if not exists payment_submitted_at timestamptz,
  add column if not exists payment_reviewed_at timestamptz,
  add column if not exists payment_reviewed_by uuid references auth.users(id),
  add column if not exists payment_review_note text,
  add column if not exists payment_received_at timestamptz;

alter table public.ride_requests
  drop constraint if exists ride_requests_payment_method_check,
  add constraint ride_requests_payment_method_check
    check (payment_method in ('cash','bank_transfer')),
  drop constraint if exists ride_requests_payment_status_check,
  add constraint ride_requests_payment_status_check
    check (payment_status in ('unpaid','pending_review','rejected','paid'));

create index if not exists ride_requests_payment_review_idx
  on public.ride_requests(driver_user_id, payment_status, updated_at desc)
  where payment_method = 'bank_transfer';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ober-ride-payment-proofs','ober-ride-payment-proofs',false,12582912,
  array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 12582912,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "passengers upload own ride payment proofs" on storage.objects;
create policy "passengers upload own ride payment proofs"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'ober-ride-payment-proofs'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (
    select 1 from public.ride_requests r
    where r.id::text = (storage.foldername(name))[2]
      and r.customer_user_id = (select auth.uid())
      and r.status = 'in_progress'
      and r.payment_method = 'bank_transfer'
      and r.payment_status in ('unpaid','rejected')
  )
);

drop policy if exists "ride participants read payment proofs" on storage.objects;
create policy "ride participants read payment proofs"
on storage.objects for select to authenticated
using (
  bucket_id = 'ober-ride-payment-proofs'
  and exists (
    select 1 from public.ride_requests r
    where r.id::text = (storage.foldername(name))[2]
      and (r.customer_user_id = (select auth.uid()) or r.driver_user_id = (select auth.uid()))
  )
);

create or replace function private.enforce_ober_ride_payment_completion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status <> 'completed' and new.status = 'completed' then
    if new.payment_method = 'cash' then
      new.payment_status := 'paid';
      new.payment_received_at := coalesce(new.payment_received_at, now());
    elsif new.payment_method = 'bank_transfer' and new.payment_status <> 'paid' then
      raise exception 'A bank transfer must be reviewed and approved before completing this ride'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists ober_enforce_ride_payment_completion on public.ride_requests;
create trigger ober_enforce_ride_payment_completion
before update of status on public.ride_requests
for each row execute function private.enforce_ober_ride_payment_completion();

create or replace function public.ober_submit_ride_payment_proof(
  p_actor_user_id uuid,
  p_ride_id uuid,
  p_proof_path text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ride public.ride_requests%rowtype;
begin
  if p_actor_user_id is null or p_ride_id is null or
     p_proof_path is null or length(trim(p_proof_path)) = 0 or
     length(p_proof_path) > 1024 then
    raise exception 'Invalid payment proof request' using errcode = '22023';
  end if;

  select * into v_ride
  from public.ride_requests
  where id = p_ride_id and customer_user_id = p_actor_user_id
  for update;

  if not found then
    raise exception 'Ride not found or not owned by this passenger' using errcode = '42501';
  end if;
  if v_ride.status <> 'in_progress' or v_ride.payment_method <> 'bank_transfer' then
    raise exception 'This ride is not awaiting a bank transfer proof' using errcode = '40001';
  end if;
  if v_ride.payment_status not in ('unpaid','rejected') then
    raise exception 'A payment proof is already awaiting review or the payment is complete' using errcode = '40001';
  end if;
  if p_proof_path not like p_actor_user_id::text || '/' || p_ride_id::text || '/%' then
    raise exception 'Payment proof path does not match the passenger and ride' using errcode = '42501';
  end if;
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'ober-ride-payment-proofs' and o.name = p_proof_path
  ) then
    raise exception 'Payment proof file was not found in private storage' using errcode = 'P0002';
  end if;

  update public.ride_requests
  set payment_status = 'pending_review',
      payment_proof_path = p_proof_path,
      payment_submitted_at = now(),
      payment_reviewed_at = null,
      payment_reviewed_by = null,
      payment_review_note = null,
      updated_at = now()
  where id = p_ride_id;

  return jsonb_build_object('ride_id',p_ride_id,'payment_status','pending_review');
end;
$$;

create or replace function public.ober_review_ride_payment(
  p_actor_user_id uuid,
  p_ride_id uuid,
  p_approve boolean,
  p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ride public.ride_requests%rowtype;
begin
  if p_actor_user_id is null or p_ride_id is null or p_approve is null then
    raise exception 'Invalid payment review request' using errcode = '22023';
  end if;

  select * into v_ride
  from public.ride_requests
  where id = p_ride_id and driver_user_id = p_actor_user_id
  for update;

  if not found then
    raise exception 'Ride not found or not assigned to this driver' using errcode = '42501';
  end if;
  if v_ride.status <> 'in_progress' or v_ride.payment_method <> 'bank_transfer'
     or v_ride.payment_status <> 'pending_review' or v_ride.payment_proof_path is null then
    raise exception 'There is no bank transfer proof awaiting review' using errcode = '40001';
  end if;

  if p_approve then
    update public.ride_requests
    set payment_status = 'paid',
        payment_received_at = now(),
        payment_reviewed_at = now(),
        payment_reviewed_by = p_actor_user_id,
        payment_review_note = nullif(left(coalesce(p_note,''),500),''),
        status = 'completed',
        final_fare_minor = estimated_fare_minor,
        completed_at = now(),
        updated_at = now()
    where id = p_ride_id;

    update public.driver_profiles
    set availability_status = 'available',
        completed_trips = completed_trips + 1,
        updated_at = now()
    where user_id = p_actor_user_id;

    insert into public.ride_status_events
      (ride_id, actor_user_id, previous_status, new_status, note)
    values
      (p_ride_id, p_actor_user_id, 'in_progress', 'completed', 'bank_transfer_approved');
  else
    update public.ride_requests
    set payment_status = 'rejected',
        payment_reviewed_at = now(),
        payment_reviewed_by = p_actor_user_id,
        payment_review_note = nullif(left(coalesce(p_note,'Comprobante rechazado'),500),''),
        updated_at = now()
    where id = p_ride_id;

    insert into public.ride_status_events
      (ride_id, actor_user_id, previous_status, new_status, note)
    values
      (p_ride_id, p_actor_user_id, 'in_progress', 'in_progress', 'bank_transfer_rejected');
  end if;

  return jsonb_build_object(
    'ride_id',p_ride_id,
    'status',case when p_approve then 'completed' else 'in_progress' end,
    'payment_status',case when p_approve then 'paid' else 'rejected' end
  );
end;
$$;

revoke all on function public.ober_submit_ride_payment_proof(uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.ober_review_ride_payment(uuid,uuid,boolean,text) from public, anon, authenticated;
grant execute on function public.ober_submit_ride_payment_proof(uuid,uuid,text) to service_role;
grant execute on function public.ober_review_ride_payment(uuid,uuid,boolean,text) to service_role;


-- Versioned booking RPC: the selected payment method is written atomically with the ride.
create or replace function public.create_ride_from_fare_quote(
  p_customer_user_id uuid,
  p_fare_quote_id uuid,
  p_pickup_label text,
  p_pickup_latitude numeric,
  p_pickup_longitude numeric,
  p_destination_label text,
  p_destination_latitude numeric,
  p_destination_longitude numeric,
  p_passenger_count smallint,
  p_payment_method text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_quote public.fare_quotes%rowtype;
  v_ride_id uuid;
begin
  if p_customer_user_id is null then
    raise exception 'Customer identity is required' using errcode = '28000';
  end if;
  if p_payment_method not in ('cash','bank_transfer') then
    raise exception 'Unsupported ride payment method' using errcode = '22023';
  end if;
  if p_fare_quote_id is null then
    raise exception 'A fare quote is required' using errcode = '22023';
  end if;
  if coalesce(length(trim(p_pickup_label)), 0) = 0
     or coalesce(length(trim(p_destination_label)), 0) = 0
     or length(trim(p_pickup_label)) > 500
     or length(trim(p_destination_label)) > 500 then
    raise exception 'Pickup and destination labels are required' using errcode = '22023';
  end if;
  if p_pickup_latitude is null or p_pickup_latitude not between -90 and 90
     or p_destination_latitude is null or p_destination_latitude not between -90 and 90
     or p_pickup_longitude is null or p_pickup_longitude not between -180 and 180
     or p_destination_longitude is null or p_destination_longitude not between -180 and 180 then
    raise exception 'Coordinates are outside valid geographic bounds' using errcode = '22023';
  end if;
  if p_passenger_count is null or p_passenger_count not between 1 and 8 then
    raise exception 'Passenger count must be between 1 and 8' using errcode = '22023';
  end if;

  update public.fare_quotes q
     set consumed_at = now()
   where q.id = p_fare_quote_id
     and q.customer_user_id = p_customer_user_id
     and q.consumed_at is null
     and q.expires_at > now()
  returning q.* into v_quote;
  if not found then
    raise exception 'Fare quote is invalid, expired, already used, or not owned by this user'
      using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.fare_rate_cards rc
    where rc.id = v_quote.rate_card_id and rc.is_active
      and rc.effective_from <= now()
      and (rc.effective_until is null or rc.effective_until > now())
      and rc.country_code = v_quote.country_code
      and rc.city_id is not distinct from v_quote.city_id
      and rc.service_code = v_quote.service_code
      and rc.currency_code = v_quote.currency_code
  ) then
    raise exception 'The market fare configuration is no longer active' using errcode = '22023';
  end if;

  insert into public.ride_requests (
    customer_user_id,country_code,city_id,service_code,status,
    pickup_label,pickup_latitude,pickup_longitude,
    destination_label,destination_latitude,destination_longitude,
    currency_code,currency_exponent,estimated_fare_minor,
    fare_quote_id,passenger_count,payment_method
  ) values (
    p_customer_user_id,v_quote.country_code,v_quote.city_id,v_quote.service_code,'requested',
    trim(p_pickup_label),p_pickup_latitude,p_pickup_longitude,
    trim(p_destination_label),p_destination_latitude,p_destination_longitude,
    v_quote.currency_code,v_quote.currency_exponent,v_quote.amount_minor,
    v_quote.id,p_passenger_count,p_payment_method
  ) returning id into v_ride_id;

  insert into public.ride_status_events(ride_id,actor_user_id,previous_status,new_status,note)
  values(v_ride_id,p_customer_user_id,null,'requested','Ride request created from a valid fare quote');
  return v_ride_id;
end;
$function$;

revoke all on function public.create_ride_from_fare_quote(uuid,uuid,text,numeric,numeric,text,numeric,numeric,smallint,text) from public,anon,authenticated;
grant execute on function public.create_ride_from_fare_quote(uuid,uuid,text,numeric,numeric,text,numeric,numeric,smallint,text) to service_role;
