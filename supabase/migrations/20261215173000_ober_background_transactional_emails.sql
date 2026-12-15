-- Durable background delivery for Ober's registered transactional email events.
create table if not exists public.ober_transactional_email_outbox (
  id uuid primary key default gen_random_uuid(),
  event_key uuid not null default gen_random_uuid() unique,
  source_table text not null check (source_table in ('ride_requests','ride_dispatch_offers','driver_applications','driver_documents','driver_vehicles','wallet_topup_requests')),
  row_id uuid not null,
  event_type text not null,
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  sent_at timestamptz,
  dead_lettered_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index if not exists ober_transactional_email_ready_idx
  on public.ober_transactional_email_outbox(available_at, created_at)
  where sent_at is null and dead_lettered_at is null;
alter table public.ober_transactional_email_outbox enable row level security;
revoke all on public.ober_transactional_email_outbox from anon, authenticated;
grant all on public.ober_transactional_email_outbox to service_role;

create or replace function public.ober_claim_transactional_email_batch(p_limit integer default 10)
returns table(id uuid, event_key uuid, source_table text, row_id uuid, event_type text, attempts integer)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with picked as (
    select o.id
      from public.ober_transactional_email_outbox o
     where o.sent_at is null and o.dead_lettered_at is null
       and o.available_at <= now()
       and (o.locked_at is null or o.locked_at < now() - interval '5 minutes')
     order by o.created_at, o.id
     for update skip locked
     limit greatest(1, least(coalesce(p_limit, 10), 25))
  ), claimed as (
    update public.ober_transactional_email_outbox o
       set locked_at = now(), attempts = o.attempts + 1
      from picked p
     where o.id = p.id
    returning o.id, o.event_key, o.source_table, o.row_id, o.event_type, o.attempts
  )
  select c.id, c.event_key, c.source_table, c.row_id, c.event_type, c.attempts from claimed c;
end;
$$;
revoke all on function public.ober_claim_transactional_email_batch(integer) from public, anon, authenticated;
grant execute on function public.ober_claim_transactional_email_batch(integer) to service_role;

create or replace function public.ober_finish_transactional_email(p_id uuid, p_success boolean, p_error text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.ober_transactional_email_outbox
     set sent_at = case when p_success then now() else null end,
         locked_at = null,
         last_error = case when p_success then null else left(coalesce(p_error,'Email delivery failed'),1000) end,
         dead_lettered_at = case when not p_success and attempts >= 10 then now() else null end,
         available_at = case when p_success then available_at else now() + make_interval(secs => least(3600, (30 * power(2, least(attempts,7)))::integer)) end
   where id = p_id and sent_at is null and dead_lettered_at is null;
end;
$$;
revoke all on function public.ober_finish_transactional_email(uuid,boolean,text) from public, anon, authenticated;
grant execute on function public.ober_finish_transactional_email(uuid,boolean,text) to service_role;

create or replace function private.enqueue_ober_transactional_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text;
  v_status text;
  v_id uuid;
begin
  v_id := new.id;
  if tg_table_name = 'ride_requests' then
    if tg_op = 'INSERT' then
      if new.status in ('requested','searching') then v_type := 'ride_requested'; end if;
    elsif old.status is distinct from new.status then
      v_type := case new.status
        when 'accepted' then 'ride_accepted'
        when 'driver_arriving' then 'driver_arriving'
        when 'in_progress' then 'ride_started'
        when 'completed' then 'ride_completed'
        when 'cancelled' then 'ride_cancelled'
        else null end;
    end if;
  elsif tg_table_name = 'ride_dispatch_offers' then
    if tg_op = 'INSERT' and new.status = 'pending' then v_type := 'driver_new_ride'; end if;
  elsif tg_table_name = 'driver_applications' then
    if old.status is distinct from new.status and new.status in ('approved','rejected') then
      v_type := case new.status when 'approved' then 'driver_approved' else 'driver_rejected' end;
    end if;
  elsif tg_table_name = 'driver_documents' then
    if old.status is distinct from new.status and new.status = 'rejected' then v_type := 'admin_notice'; end if;
  elsif tg_table_name = 'driver_vehicles' then
    if old.verification_status is distinct from new.verification_status and new.verification_status in ('approved','rejected','suspended') then v_type := 'admin_notice'; end if;
  elsif tg_table_name = 'wallet_topup_requests' then
    if old.status is distinct from new.status and new.status in ('approved','rejected') then v_type := 'admin_notice'; end if;
  end if;

  if v_type is not null then
    insert into public.ober_transactional_email_outbox(source_table,row_id,event_type)
    values (tg_table_name,v_id,v_type);
  end if;
  return new;
end;
$$;
revoke all on function private.enqueue_ober_transactional_email() from public, anon, authenticated;

drop trigger if exists ober_email_ride_insert on public.ride_requests;
create trigger ober_email_ride_insert after insert on public.ride_requests
for each row execute function private.enqueue_ober_transactional_email();
drop trigger if exists ober_email_ride_status_update on public.ride_requests;
create trigger ober_email_ride_status_update after update of status on public.ride_requests
for each row execute function private.enqueue_ober_transactional_email();

drop trigger if exists ober_email_driver_offer_insert on public.ride_dispatch_offers;
create trigger ober_email_driver_offer_insert after insert on public.ride_dispatch_offers
for each row execute function private.enqueue_ober_transactional_email();

drop trigger if exists ober_email_driver_application_update on public.driver_applications;
create trigger ober_email_driver_application_update after update of status on public.driver_applications
for each row execute function private.enqueue_ober_transactional_email();
drop trigger if exists ober_email_driver_document_update on public.driver_documents;
create trigger ober_email_driver_document_update after update of status on public.driver_documents
for each row execute function private.enqueue_ober_transactional_email();
drop trigger if exists ober_email_driver_vehicle_update on public.driver_vehicles;
create trigger ober_email_driver_vehicle_update after update of verification_status on public.driver_vehicles
for each row execute function private.enqueue_ober_transactional_email();
drop trigger if exists ober_email_wallet_topup_update on public.wallet_topup_requests;
create trigger ober_email_wallet_topup_update after update of status on public.wallet_topup_requests
for each row execute function private.enqueue_ober_transactional_email();

-- One-minute worker cadence; credentials remain in Vault, not in this migration.
do $$
declare v_job bigint;
begin
  select jobid into v_job from cron.job where jobname = 'ober-transactional-email-worker';
  if v_job is not null then perform cron.unschedule(v_job); end if;
end;
$$;
select cron.schedule(
  'ober-transactional-email-worker',
  '* * * * *',
  $job$
    select net.http_post(
      url := 'https://xttnnyykvhbajfkqjuxx.supabase.co/functions/v1/process-ober-transactional-emails',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-ober-worker-secret',(select decrypted_secret from vault.decrypted_secrets where name='OBER_WEBHOOK_WORKER_SECRET')
      ),
      body := '{}'::jsonb
    );
  $job$
);
