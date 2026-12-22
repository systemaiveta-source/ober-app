create or replace function public.ober_get_my_corporate_invitations()
returns table (
  membership_id uuid,
  company_id uuid,
  company_name text,
  country_code char(2),
  invited_at timestamptz
)
language sql
stable
security definer
set search_path = public, auth
as $function$
  select m.id, c.id, c.company_name, c.country_code, m.invited_at
  from public.ober_corporate_driver_memberships m
  join public.ober_corporate_companies c on c.id = m.company_id
  where auth.uid() is not null
    and m.driver_user_id = auth.uid()
    and m.status = 'pending'
    and c.status = 'active'
  order by m.invited_at desc;
$function$;
revoke all on function public.ober_get_my_corporate_invitations() from public, anon;
grant execute on function public.ober_get_my_corporate_invitations() to authenticated;
comment on function public.ober_get_my_corporate_invitations() is
  'Returns only active-company invitations addressed to the authenticated driver, with minimal company identity details.';
