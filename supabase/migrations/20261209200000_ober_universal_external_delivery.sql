-- Universal partner delivery API: external orders are isolated from passenger rides.
create extension if not exists pgcrypto;

create table if not exists public.delivery_partners (
  id uuid primary key default gen_random_uuid(),
  partner_code text not null unique,
  display_name text not null,
  api_key_hash text not null,
  webhook_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.external_delivery_orders (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.delivery_partners(id),
  external_order_id text not null,
  external_store_id text not null,
  store_name text not null,
  customer_name text not null,
  customer_phone text not null,
  pickup_address text not null,
  pickup_latitude numeric(10,7) not null check (pickup_latitude between -90 and 90),
  pickup_longitude numeric(10,7) not null check (pickup_longitude between -180 and 180),
  delivery_address text not null,
  delivery_latitude numeric(10,7) not null check (delivery_latitude between -90 and 90),
  delivery_longitude numeric(10,7) not null check (delivery_longitude between -180 and 180),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  merchant_approved_at timestamptz not null,
  currency_code text not null references public.currencies(code),
  delivery_fee_minor bigint not null check (delivery_fee_minor >= 0),
  currency_exponent smallint not null default 2 check (currency_exponent between 0 and 4),
  driver_payment_method text not null check (driver_payment_method in ('cash','bank_transfer')),
  driver_payment_status text not null default 'due' check (driver_payment_status in ('due','reported_paid','confirmed','disputed')),
  status text not null default 'searching' check (status in ('searching','accepted','at_pickup','picked_up','in_transit','delivered','cancelled','no_driver')),
  assigned_driver_user_id uuid references public.driver_profiles(user_id),
  assigned_vehicle_id uuid references public.driver_vehicles(id),
  idempotency_key text not null,
  accepted_at timestamptz,
  picked_up_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(partner_id, external_order_id),
  unique(partner_id, idempotency_key)
);
create index if not exists external_delivery_dispatch_idx
  on public.external_delivery_orders(status, created_at desc);
create index if not exists external_delivery_driver_idx
  on public.external_delivery_orders(assigned_driver_user_id, status, created_at desc);

create table if not exists public.external_delivery_events (
  id uuid primary key default gen_random_uuid(),
  delivery_order_id uuid not null references public.external_delivery_orders(id) on delete cascade,
  actor_driver_user_id uuid references public.driver_profiles(user_id),
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.delivery_partners enable row level security;
alter table public.external_delivery_orders enable row level security;
alter table public.external_delivery_events enable row level security;
revoke all on public.delivery_partners, public.external_delivery_orders, public.external_delivery_events from anon, authenticated;
grant all on public.delivery_partners, public.external_delivery_orders, public.external_delivery_events to service_role;

create or replace function public.ober_accept_external_delivery(p_order_id uuid, p_driver_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.external_delivery_orders%rowtype;
  v_vehicle_id uuid;
begin
  select * into v_order from public.external_delivery_orders where id=p_order_id for update;
  if not found or v_order.status <> 'searching' or v_order.assigned_driver_user_id is not null then
    raise exception 'Delivery offer is no longer available' using errcode='40001';
  end if;
  select dv.id into v_vehicle_id
    from public.driver_profiles dp
    join public.driver_vehicles dv on dv.driver_user_id=dp.user_id
    join public.driver_live_locations dl on dl.driver_user_id=dp.user_id
   where dp.user_id=p_driver_user_id
     and dp.onboarding_status='approved'
     and dp.availability_status='available'
     and dp.archived_at is null
     and dv.service_code='delivery'
     and dv.verification_status='approved' and dv.is_active
     and dl.recorded_at >= now()-interval '90 seconds'
     and exists (select 1 from public.driver_wallets dw where dw.driver_user_id=p_driver_user_id and dw.balance_minor > 0)
     and not exists (
       select 1 from public.ride_requests rr
        where rr.driver_user_id=p_driver_user_id
          and rr.status in ('accepted','driver_arriving','in_progress')
     )
     and not exists (
       select 1 from public.external_delivery_orders eo
        where eo.assigned_driver_user_id=p_driver_user_id
          and eo.status in ('accepted','at_pickup','picked_up','in_transit')
     )
   order by dv.created_at desc
   limit 1;
  if v_vehicle_id is null then
    raise exception 'Driver is not eligible for delivery' using errcode='42501';
  end if;

  update public.external_delivery_orders
     set assigned_driver_user_id=p_driver_user_id,
         assigned_vehicle_id=v_vehicle_id,
         status='accepted', accepted_at=now(), updated_at=now()
   where id=p_order_id;
  insert into public.external_delivery_events(delivery_order_id,actor_driver_user_id,event_type)
  values(p_order_id,p_driver_user_id,'driver_accepted');
  return jsonb_build_object('order_id',p_order_id,'status','accepted');
end;
$$;
revoke all on function public.ober_accept_external_delivery(uuid,uuid) from public, anon, authenticated;
grant execute on function public.ober_accept_external_delivery(uuid,uuid) to service_role;

create or replace function public.ober_transition_external_delivery(
  p_order_id uuid, p_driver_user_id uuid, p_next_status text, p_details jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_order public.external_delivery_orders%rowtype;
begin
  select * into v_order from public.external_delivery_orders
   where id=p_order_id and assigned_driver_user_id=p_driver_user_id for update;
  if not found then raise exception 'Assigned delivery not found' using errcode='42501'; end if;
  if not (
    (v_order.status='accepted' and p_next_status='at_pickup') or
    (v_order.status='at_pickup' and p_next_status='picked_up') or
    (v_order.status='picked_up' and p_next_status='in_transit') or
    (v_order.status='in_transit' and p_next_status='delivered')
  ) then raise exception 'Invalid delivery status transition' using errcode='22023'; end if;
  update public.external_delivery_orders
     set status=p_next_status,
         picked_up_at=case when p_next_status='picked_up' then now() else picked_up_at end,
         delivered_at=case when p_next_status='delivered' then now() else delivered_at end,
         updated_at=now()
   where id=p_order_id;
  insert into public.external_delivery_events(delivery_order_id,actor_driver_user_id,event_type,details)
  values(p_order_id,p_driver_user_id,p_next_status,coalesce(p_details,'{}'::jsonb));
  return jsonb_build_object('order_id',p_order_id,'status',p_next_status);
end;
$$;
revoke all on function public.ober_transition_external_delivery(uuid,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.ober_transition_external_delivery(uuid,uuid,text,jsonb) to service_role;
