-- OBER administrative operations: scoped read access, application decisions and reversible driver archive.
alter table public.driver_profiles
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references auth.users(id);

alter table public.driver_applications enable row level security;
alter table public.profiles enable row level security;
alter table public.ride_requests enable row level security;
alter table public.driver_live_locations enable row level security;
alter table public.ride_status_events enable row level security;
alter table public.driver_wallets enable row level security;
alter table public.wallet_transactions enable row level security;

grant select on public.driver_applications, public.profiles, public.ride_requests,
  public.driver_live_locations, public.ride_status_events, public.driver_wallets,
  public.wallet_transactions to authenticated;

drop policy if exists "admins read driver applications" on public.driver_applications;
create policy "admins read driver applications" on public.driver_applications
  for select to authenticated using (public.ober_is_admin());

drop policy if exists "admins read user profiles" on public.profiles;
create policy "admins read user profiles" on public.profiles
  for select to authenticated using (public.ober_is_admin());

drop policy if exists "admins read all ride requests" on public.ride_requests;
create policy "admins read all ride requests" on public.ride_requests
  for select to authenticated using (public.ober_is_admin());

drop policy if exists "admins read live driver locations" on public.driver_live_locations;
create policy "admins read live driver locations" on public.driver_live_locations
  for select to authenticated using (public.ober_is_admin());

drop policy if exists "admins read ride status history" on public.ride_status_events;
create policy "admins read ride status history" on public.ride_status_events
  for select to authenticated using (public.ober_is_admin());

drop policy if exists "admins read driver wallets" on public.driver_wallets;
create policy "admins read driver wallets" on public.driver_wallets
  for select to authenticated using (public.ober_is_admin());

drop policy if exists "admins read wallet transactions" on public.wallet_transactions;
create policy "admins read wallet transactions" on public.wallet_transactions
  for select to authenticated using (public.ober_is_admin());

create or replace function public.ober_admin_review_driver_application(
  p_application_id uuid,
  p_status text,
  p_reason text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_application public.driver_applications%rowtype;
begin
  if not public.ober_is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_status not in ('approved','rejected','under_review') then
    raise exception 'Invalid application decision' using errcode = '22023';
  end if;

  select * into v_application
  from public.driver_applications
  where id = p_application_id
  for update;

  if not found then
    raise exception 'Driver application not found' using errcode = 'P0002';
  end if;

  if p_status = 'approved' then
    update public.driver_profiles
      set onboarding_status = 'approved',
          moderation_reason = null,
          updated_at = now()
    where user_id = v_application.user_id;
  elsif p_status = 'rejected' then
    update public.driver_profiles
      set onboarding_status = 'rejected',
          availability_status = 'offline',
          moderation_reason = nullif(trim(coalesce(p_reason,'')), ''),
          updated_at = now()
    where user_id = v_application.user_id;
  end if;

  if not found and p_status <> 'under_review' then
    raise exception 'Driver profile not found' using errcode = 'P0002';
  end if;

  update public.driver_applications
    set status = p_status,
        reviewed_at = case when p_status = 'under_review' then null else now() end,
        reviewed_by = case when p_status = 'under_review' then null else auth.uid() end
  where id = p_application_id;

  return jsonb_build_object(
    'application_id', p_application_id,
    'driver_user_id', v_application.user_id,
    'status', p_status
  );
end;
$$;
revoke all on function public.ober_admin_review_driver_application(uuid,text,text) from public, anon;
grant execute on function public.ober_admin_review_driver_application(uuid,text,text) to authenticated;

create or replace function public.ober_admin_archive_driver(
  p_driver_user_id uuid,
  p_reason text default 'Cuenta archivada por administración'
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
    set archived_at = coalesce(archived_at, now()),
        archived_by = auth.uid(),
        onboarding_status = 'suspended',
        availability_status = 'paused',
        moderation_reason = nullif(trim(coalesce(p_reason,'')), ''),
        suspended_at = coalesce(suspended_at, now()),
        suspended_by = auth.uid(),
        updated_at = now()
  where user_id = p_driver_user_id;

  if not found then
    raise exception 'Driver not found' using errcode = 'P0002';
  end if;

  update public.driver_applications
    set status = 'suspended',
        reviewed_at = now(),
        reviewed_by = auth.uid()
  where user_id = p_driver_user_id
    and status not in ('rejected','suspended');

  return jsonb_build_object('driver_user_id',p_driver_user_id,'archived',true);
end;
$$;
revoke all on function public.ober_admin_archive_driver(uuid,text) from public, anon;
grant execute on function public.ober_admin_archive_driver(uuid,text) to authenticated;
