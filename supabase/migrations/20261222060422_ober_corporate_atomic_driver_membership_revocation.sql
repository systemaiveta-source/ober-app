create or replace function public.ober_corporate_revoke_driver_membership(p_membership_id uuid)
returns public.ober_corporate_driver_memberships
language plpgsql
security definer
set search_path = public, auth
as $function$
declare
  membership_row public.ober_corporate_driver_memberships;
  changed_at timestamptz := now();
begin
  if auth.uid() is null then
    raise exception 'Authentication required.';
  end if;
  select m.* into membership_row
  from public.ober_corporate_driver_memberships m
  join public.ober_corporate_companies c on c.id = m.company_id
  where m.id = p_membership_id
    and c.admin_user_id = auth.uid()
    and c.status = 'active'
    and m.status in ('pending','active')
  for update of m;
  if not found then
    raise exception 'Membership not found or not manageable by this company.';
  end if;
  update public.ober_corporate_driver_memberships
    set status = 'revoked', responded_at = changed_at, updated_at = changed_at
    where id = p_membership_id
    returning * into membership_row;
  update public.ober_corporate_company_vehicles
    set status = 'revoked', revoked_at = changed_at
    where company_id = membership_row.company_id
      and driver_user_id = membership_row.driver_user_id
      and status = 'active';
  return membership_row;
end;
$function$;
revoke all on function public.ober_corporate_revoke_driver_membership(uuid) from public,anon;
grant execute on function public.ober_corporate_revoke_driver_membership(uuid) to authenticated;
comment on function public.ober_corporate_revoke_driver_membership(uuid) is
  'Atomically ends a company-driver membership and releases all active vehicle assignments for that driver in that company.';
