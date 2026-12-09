-- Durable OBER -> partner webhook outbox. Events are captured in the same transaction as delivery state changes.
create table if not exists public.external_delivery_webhook_outbox (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null unique default gen_random_uuid(),
  delivery_order_id uuid not null references public.external_delivery_orders(id) on delete cascade,
  payload jsonb not null,
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  sent_at timestamptz,
  dead_lettered_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index if not exists external_delivery_webhook_outbox_ready_idx
  on public.external_delivery_webhook_outbox(available_at, created_at)
  where sent_at is null and dead_lettered_at is null;
alter table public.external_delivery_webhook_outbox enable row level security;
revoke all on public.external_delivery_webhook_outbox from anon, authenticated;
grant all on public.external_delivery_webhook_outbox to service_role;

create or replace function public.enqueue_external_delivery_webhook()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_order public.external_delivery_orders%rowtype;
begin
  select * into v_order from public.external_delivery_orders where id = new.delivery_order_id;
  if not found then return new; end if;
  insert into public.external_delivery_webhook_outbox(delivery_order_id, payload)
  values (
    v_order.id,
    jsonb_build_object(
      'external_order_id', v_order.external_order_id,
      'delivery_id', v_order.id,
      'status', v_order.status,
      'delivery_fee_minor', v_order.delivery_fee_minor,
      'currency_code', v_order.currency_code,
      'driver_payment_method', v_order.driver_payment_method,
      'occurred_at', new.created_at,
      'event_type', new.event_type
    )
  );
  return new;
end;
$$;
revoke all on function public.enqueue_external_delivery_webhook() from public, anon, authenticated;
drop trigger if exists external_delivery_webhook_enqueue on public.external_delivery_events;
create trigger external_delivery_webhook_enqueue
after insert on public.external_delivery_events
for each row execute function public.enqueue_external_delivery_webhook();

create or replace function public.ober_claim_delivery_webhook_batch(p_limit integer default 20)
returns table(id uuid, event_id uuid, delivery_order_id uuid, payload jsonb, partner_webhook_url text, attempts integer)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with picked as (
    select o.id
    from public.external_delivery_webhook_outbox o
    where o.sent_at is null and o.dead_lettered_at is null
      and o.available_at <= now()
      and (o.locked_at is null or o.locked_at < now() - interval '5 minutes')
      and exists (
        select 1
        from public.external_delivery_orders d
        join public.delivery_partners p on p.id = d.partner_id
        where d.id = o.delivery_order_id and p.is_active
      )
      -- Preserve event order per delivery: never send a later transition while
      -- an earlier event for the same order is still waiting or retrying.
      and not exists (
        select 1
        from public.external_delivery_webhook_outbox earlier
        where earlier.delivery_order_id = o.delivery_order_id
          and earlier.sent_at is null
          and earlier.dead_lettered_at is null
          and (
            earlier.created_at < o.created_at
            or (earlier.created_at = o.created_at and earlier.id < o.id)
          )
      )
    order by o.created_at, o.id
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 20), 100))
  ), claimed as (
    update public.external_delivery_webhook_outbox o
       set locked_at = now(), attempts = o.attempts + 1
      from picked p
     where o.id = p.id
    returning o.id, o.event_id, o.delivery_order_id, o.payload, o.attempts
  )
  select c.id, c.event_id, c.delivery_order_id, c.payload, p.webhook_url, c.attempts
    from claimed c
    join public.external_delivery_orders d on d.id = c.delivery_order_id
    join public.delivery_partners p on p.id = d.partner_id
   where p.is_active;
end;
$$;
revoke all on function public.ober_claim_delivery_webhook_batch(integer) from public, anon, authenticated;
grant execute on function public.ober_claim_delivery_webhook_batch(integer) to service_role;

create or replace function public.ober_finish_delivery_webhook(p_id uuid, p_success boolean, p_error text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.external_delivery_webhook_outbox
     set sent_at = case when p_success then now() else null end,
         locked_at = null,
         last_error = case when p_success then null else left(coalesce(p_error, 'Delivery failed'), 1000) end,
         dead_lettered_at = case when not p_success and attempts >= 10 then now() else null end,
         available_at = case when p_success then available_at else now() + make_interval(secs => least(3600, (30 * power(2, least(attempts, 7)))::integer)) end
   where id = p_id and sent_at is null and dead_lettered_at is null;
end;
$$;
revoke all on function public.ober_finish_delivery_webhook(uuid,boolean,text) from public, anon, authenticated;
grant execute on function public.ober_finish_delivery_webhook(uuid,boolean,text) to service_role;

-- Enqueue the initial searching state in the same transaction as order creation.
create or replace function public.ober_enqueue_initial_delivery_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.external_delivery_events(delivery_order_id, event_type, details)
  values (new.id, 'delivery_created', jsonb_build_object('source', 'partner_api'));
  return new;
end;
$$;
revoke all on function public.ober_enqueue_initial_delivery_event() from public, anon, authenticated;
drop trigger if exists ober_initial_delivery_event on public.external_delivery_orders;
create trigger ober_initial_delivery_event
after insert on public.external_delivery_orders
for each row execute function public.ober_enqueue_initial_delivery_event();
