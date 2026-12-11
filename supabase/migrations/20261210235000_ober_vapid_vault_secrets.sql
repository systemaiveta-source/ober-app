create or replace function public.get_ober_integration_secret(p_name text)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select s.decrypted_secret
  from vault.decrypted_secrets s
  where s.name = p_name
    and p_name in (
      'OBER_WEBHOOK_SECRET',
      'OBER_WEBHOOK_WORKER_SECRET',
      'VAPID_PUBLIC_KEY',
      'VAPID_PRIVATE_KEY'
    )
  limit 1;
$function$;

revoke all on function public.get_ober_integration_secret(text) from public, anon, authenticated;
grant execute on function public.get_ober_integration_secret(text) to service_role;
