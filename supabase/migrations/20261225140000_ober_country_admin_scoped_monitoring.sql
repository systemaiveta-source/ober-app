-- Country-scoped, read-only monitoring for Ober national administrators.
-- Country administrators never become global admins and cannot mutate operational records.

create or replace function public.ober_is_country_admin(p_country_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $function$
  select auth.uid() is not null
    and exists (
      select 1
      from public.user_roles ur
      where ur.user_id = auth.uid()
        and ur.role = 'country_admin'
        and ur.city_id is null
        and ur.country_code::text = upper(trim(p_country_code))
    );
$function$;

revoke all on function public.ober_is_country_admin(text) from public, anon;
grant execute on function public.ober_is_country_admin(text) to authenticated;

create or replace function public.ober_admin_assign_country_admin(
  p_user_id uuid,
  p_country_code text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_country_code text := upper(trim(coalesce(p_country_code, '')));
begin
  if not public.ober_is_admin() then
    raise exception 'Only a global Ober administrator can assign country administrators.' using errcode = '42501';
  end if;
  if p_user_id is null or v_country_code !~ '^[A-Z]{2}$' then
    raise exception 'A valid user and ISO country code are required.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.countries c
    where c.code::text = v_country_code and c.is_enabled = true
  ) then
    raise exception 'The selected country is not enabled in Ober.' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'The selected user does not exist.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.user_roles ur
    where ur.user_id = p_user_id
      and ur.role = 'country_admin'
      and ur.country_code::text = v_country_code
      and ur.city_id is null
  ) then
    insert into public.user_roles (user_id, role, country_code, city_id, assigned_by)
    values (p_user_id, 'country_admin', v_country_code, null, auth.uid());
  end if;

  return jsonb_build_object('success', true, 'user_id', p_user_id, 'role', 'country_admin', 'country_code', v_country_code);
end;
$function$;

revoke all on function public.ober_admin_assign_country_admin(uuid, text) from public, anon;
grant execute on function public.ober_admin_assign_country_admin(uuid, text) to authenticated;

create or replace function public.ober_admin_revoke_country_admin(
  p_user_id uuid,
  p_country_code text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_country_code text := upper(trim(coalesce(p_country_code, '')));
  v_deleted integer := 0;
begin
  if not public.ober_is_admin() then
    raise exception 'Only a global Ober administrator can revoke country administrators.' using errcode = '42501';
  end if;
  if p_user_id is null or v_country_code !~ '^[A-Z]{2}$' then
    raise exception 'A valid user and ISO country code are required.' using errcode = '22023';
  end if;

  delete from public.user_roles ur
  where ur.user_id = p_user_id
    and ur.role = 'country_admin'
    and ur.country_code::text = v_country_code
    and ur.city_id is null;
  get diagnostics v_deleted = row_count;

  return jsonb_build_object('success', true, 'user_id', p_user_id, 'country_code', v_country_code, 'revoked', v_deleted > 0);
end;
$function$;

revoke all on function public.ober_admin_revoke_country_admin(uuid, text) from public, anon;
grant execute on function public.ober_admin_revoke_country_admin(uuid, text) to authenticated;

create or replace function public.ober_country_monitoring_summary(p_country_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_country_code text := upper(trim(coalesce(p_country_code, '')));
  v_summary jsonb;
begin
  if v_country_code !~ '^[A-Z]{2}$'
    or not (public.ober_is_admin() or public.ober_is_country_admin(v_country_code)) then
    raise exception 'You are not authorized to view this country dashboard.' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'country_code', v_country_code,
    'country_name', (select c.name from public.countries c where c.code::text = v_country_code),
    'users', (select count(*) from public.profiles p where p.country_code::text = v_country_code),
    'drivers', (select count(*) from public.driver_profiles d where d.country_code::text = v_country_code and d.archived_at is null),
    'available_drivers', (select count(*) from public.driver_profiles d where d.country_code::text = v_country_code and d.onboarding_status = 'approved' and d.availability_status = 'available' and d.archived_at is null),
    'vehicles', (select count(*) from public.driver_vehicles v join public.driver_profiles d on d.user_id = v.driver_user_id where d.country_code::text = v_country_code),
    'active_vehicles', (select count(*) from public.driver_vehicles v join public.driver_profiles d on d.user_id = v.driver_user_id where d.country_code::text = v_country_code and v.is_active = true and v.verification_status = 'approved'),
    'rides', (select count(*) from public.ride_requests r where r.country_code::text = v_country_code),
    'active_rides', (select count(*) from public.ride_requests r where r.country_code::text = v_country_code and r.status in ('requested','searching','accepted','driver_arriving','in_progress')),
    'applications', (select count(*) from public.driver_applications a where a.country_code::text = v_country_code),
    'pending_applications', (select count(*) from public.driver_applications a where a.country_code::text = v_country_code and a.status in ('pending','under_review')),
    'gps_recent', (select count(*) from public.driver_live_locations l join public.driver_profiles d on d.user_id = l.driver_user_id where d.country_code::text = v_country_code and l.recorded_at >= now() - interval '2 minutes'),
    'topups', (select count(*) from public.wallet_topup_requests t where t.country_code::text = v_country_code),
    'pending_topups', (select count(*) from public.wallet_topup_requests t where t.country_code::text = v_country_code and t.status = 'pending')
  ) into v_summary;

  return v_summary;
end;
$function$;

revoke all on function public.ober_country_monitoring_summary(text) from public, anon;
grant execute on function public.ober_country_monitoring_summary(text) to authenticated;

drop policy if exists "country admins read same country profiles" on public.profiles;
create policy "country admins read same country profiles"
  on public.profiles for select to authenticated
  using (public.ober_is_country_admin(country_code::text));

drop policy if exists "country admins read same country drivers" on public.driver_profiles;
create policy "country admins read same country drivers"
  on public.driver_profiles for select to authenticated
  using (public.ober_is_country_admin(country_code::text));

drop policy if exists "country admins read same country applications" on public.driver_applications;
create policy "country admins read same country applications"
  on public.driver_applications for select to authenticated
  using (public.ober_is_country_admin(country_code::text));

drop policy if exists "country admins read same country rides" on public.ride_requests;
create policy "country admins read same country rides"
  on public.ride_requests for select to authenticated
  using (public.ober_is_country_admin(country_code::text));

drop policy if exists "country admins read same country vehicles" on public.driver_vehicles;
create policy "country admins read same country vehicles"
  on public.driver_vehicles for select to authenticated
  using (
    exists (
      select 1 from public.driver_profiles d
      where d.user_id = driver_vehicles.driver_user_id
        and public.ober_is_country_admin(d.country_code::text)
    )
  );

drop policy if exists "country admins read same country live locations" on public.driver_live_locations;
create policy "country admins read same country live locations"
  on public.driver_live_locations for select to authenticated
  using (
    exists (
      select 1 from public.driver_profiles d
      where d.user_id = driver_live_locations.driver_user_id
        and public.ober_is_country_admin(d.country_code::text)
    )
  );
