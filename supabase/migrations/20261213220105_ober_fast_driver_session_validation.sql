create or replace function public.ober_validate_driver_session(
  p_user_id uuid,
  p_session_id uuid
)
returns boolean
language sql
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from auth.sessions s
    join auth.users u on u.id = s.user_id
    where s.id = p_session_id
      and s.user_id = p_user_id
      and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now())
  );
$function$;

revoke all on function public.ober_validate_driver_session(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ober_validate_driver_session(uuid, uuid) to service_role;
