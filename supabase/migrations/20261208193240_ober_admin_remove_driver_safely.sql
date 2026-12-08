-- Retire a driver from the active fleet without destroying the account or trip audit trail.
create or replace function public.ober_admin_remove_driver(
  p_driver_user_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if not public.ober_is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  update public.driver_profiles
  set onboarding_status = 'rejected',
      availability_status = 'offline',
      moderation_reason = coalesce(nullif(trim(p_reason), ''), 'Retirado por administración'),
      suspended_at = null,
      suspended_by = null,
      updated_at = now()
  where user_id = p_driver_user_id;

  if not found then
    raise exception 'Driver not found' using errcode = 'P0002';
  end if;

  update public.driver_applications
  set status = 'rejected',
      reviewed_at = now(),
      reviewed_by = auth.uid()
  where user_id = p_driver_user_id;

  return jsonb_build_object('driver_user_id', p_driver_user_id, 'status', 'rejected', 'removed_from_fleet', true);
end;
$$;

revoke all on function public.ober_admin_remove_driver(uuid, text) from public, anon;
grant execute on function public.ober_admin_remove_driver(uuid, text) to authenticated;
