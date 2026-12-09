-- Restrict retrieval of OBER webhook credentials to Edge Functions using service_role.
create or replace function public.get_ober_integration_secret(p_name text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.decrypted_secret
    from vault.decrypted_secrets s
   where s.name = p_name
     and p_name in ('OBER_WEBHOOK_SECRET', 'OBER_WEBHOOK_WORKER_SECRET')
   limit 1;
$$;

revoke all on function public.get_ober_integration_secret(text) from public, anon, authenticated;
grant execute on function public.get_ober_integration_secret(text) to service_role;
