alter table public.country_wallet_settings
  add column if not exists fx_updated_at timestamptz,
  add column if not exists fx_source_timestamp timestamptz,
  add column if not exists fx_usdt_usd_rate numeric(20,10) not null default 1,
  add column if not exists fx_last_error text;

create table if not exists public.ober_fx_rates (
  currency_code text primary key,
  usd_to_local_rate numeric(24,10) not null check (usd_to_local_rate > 0),
  source text not null,
  source_timestamp timestamptz not null,
  fetched_at timestamptz not null default now()
);
alter table public.ober_fx_rates enable row level security;
revoke all on public.ober_fx_rates from anon, authenticated;
grant select on public.ober_fx_rates to service_role;

create or replace function public.ober_verify_fx_sync_secret(p_secret text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name = 'OBER_FX_SYNC_SECRET'
      and decrypted_secret = p_secret
  );
$$;
revoke all on function public.ober_verify_fx_sync_secret(text) from public, anon, authenticated;
grant execute on function public.ober_verify_fx_sync_secret(text) to service_role;

select vault.create_secret(encode(gen_random_bytes(32),'hex'),'OBER_FX_SYNC_SECRET','Secret for authenticated scheduled OBER FX synchronization')
where not exists (select 1 from vault.secrets where name='OBER_FX_SYNC_SECRET');

select cron.unschedule(jobid) from cron.job where jobname='ober-usdt-fx-sync';

select cron.schedule(
  'ober-usdt-fx-sync',
  '15 * * * *',
  $job$
    select net.http_post(
      url := 'https://xttnnyykvhbajfkqjuxx.supabase.co/functions/v1/sync-fx-rates',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-ober-fx-secret',(select decrypted_secret from vault.decrypted_secrets where name='OBER_FX_SYNC_SECRET')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 20000
    );
  $job$
);
