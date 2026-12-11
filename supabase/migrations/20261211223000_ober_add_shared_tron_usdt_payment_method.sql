-- Register the shared ober USDT receiving address on every country
-- where the USDT wallet is enabled and TRC20 is an accepted network.

create unique index if not exists platform_payment_methods_usdt_trc20_country_uidx
on public.platform_payment_methods (country_code, currency_code, payment_type, account_number)
where payment_type = 'crypto' and currency_code = 'USDT' and account_number = 'TPYaLNqSeUAuVKTSPpMZ6gU3rPXwKB7PE2';

create or replace function public.ober_sync_country_usdt_tron_payment_method()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.is_enabled and new.wallet_currency_code = 'USDT'
     and 'TRC20' = any(new.accepted_networks) then
    insert into public.platform_payment_methods
      (country_code, name, instructions, account_name, account_number,
       payment_type, currency_code, is_active, sort_order)
    values
      (new.country_code, 'USDT - Red TRON (TRC20)',
       'Red: TRON (TRC20). Enviar únicamente USDT por esta red. Verifica la red antes de confirmar el envío.',
       'ober - Billetera USDT TRON', 'TPYaLNqSeUAuVKTSPpMZ6gU3rPXwKB7PE2',
       'crypto', 'USDT', true, 0)
    on conflict (country_code, currency_code, payment_type, account_number)
      where payment_type = 'crypto' and currency_code = 'USDT'
        and account_number = 'TPYaLNqSeUAuVKTSPpMZ6gU3rPXwKB7PE2'
    do update set
      name = excluded.name,
      instructions = excluded.instructions,
      account_name = excluded.account_name,
      is_active = true,
      updated_at = now();
  else
    update public.platform_payment_methods
       set is_active = false, updated_at = now()
     where country_code = new.country_code
       and payment_type = 'crypto'
       and currency_code = 'USDT'
       and account_number = 'TPYaLNqSeUAuVKTSPpMZ6gU3rPXwKB7PE2';
  end if;
  return new;
end;
$$;

revoke all on function public.ober_sync_country_usdt_tron_payment_method() from public, anon, authenticated;

drop trigger if exists trg_ober_sync_country_usdt_tron_payment_method
on public.country_wallet_settings;

create trigger trg_ober_sync_country_usdt_tron_payment_method
after insert or update of is_enabled, wallet_currency_code, accepted_networks
on public.country_wallet_settings
for each row
execute function public.ober_sync_country_usdt_tron_payment_method();

insert into public.platform_payment_methods
  (country_code, name, instructions, account_name, account_number,
   payment_type, currency_code, is_active, sort_order)
select c.country_code, 'USDT - Red TRON (TRC20)',
       'Red: TRON (TRC20). Enviar únicamente USDT por esta red. Verifica la red antes de confirmar el envío.',
       'ober - Billetera USDT TRON', 'TPYaLNqSeUAuVKTSPpMZ6gU3rPXwKB7PE2',
       'crypto', 'USDT', true, 0
from public.country_wallet_settings c
where c.is_enabled and c.wallet_currency_code = 'USDT'
  and 'TRC20' = any(c.accepted_networks)
on conflict (country_code, currency_code, payment_type, account_number)
  where payment_type = 'crypto' and currency_code = 'USDT'
    and account_number = 'TPYaLNqSeUAuVKTSPpMZ6gU3rPXwKB7PE2'
do update set name = excluded.name, instructions = excluded.instructions,
              account_name = excluded.account_name, is_active = true,
              updated_at = now();
