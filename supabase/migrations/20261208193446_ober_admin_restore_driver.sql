create or replace function public.ober_admin_restore_driver(
  p_driver_user_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if not public.ober_is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  update public.driver_profiles
    set archived_at = null,
        archived_by = null,
        onboarding_status = 'pending',
        availability_status = 'offline',
        moderation_reason = null,
        suspended_at = null,
        suspended_by = null,
        updated_at = now()
  where user_id = p_driver_user_id;

  if not found then
    raise exception 'Driver not found' using errcode = 'P0002';
  end if;

  update public.driver_applications
    set status = 'pending',
        reviewed_at = null,
        reviewed_by = null
  where user_id = p_driver_user_id
    and status = 'suspended';

  return jsonb_build_object('driver_user_id',p_driver_user_id,'archived',false,'status','pending');
end;
$$;
revoke all on function public.ober_admin_restore_driver(uuid) from public, anon;
grant execute on function public.ober_admin_restore_driver(uuid) to authenticated;
