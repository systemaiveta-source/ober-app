-- Nearby dispatch requires a fresh GPS position, an approved vehicle and positive prepaid credit.
alter table public.market_settings
  add column if not exists driver_dispatch_radius_km numeric(6,2) not null default 25.00;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.market_settings'::regclass
      and conname = 'market_settings_driver_dispatch_radius_check'
  ) then
    alter table public.market_settings
      add constraint market_settings_driver_dispatch_radius_check
      check (driver_dispatch_radius_km >= 1 and driver_dispatch_radius_km <= 100);
  end if;
end $$;

create or replace function public.ober_set_driver_availability(p_available boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_profile public.driver_profiles%rowtype;
  v_balance bigint;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select * into v_profile
  from public.driver_profiles
  where user_id = v_user_id
  for update;

  if not found or v_profile.onboarding_status <> 'approved' or v_profile.archived_at is not null then
    raise exception 'Driver account is not approved for operation' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.ride_requests
    where driver_user_id = v_user_id
      and status in ('accepted','driver_arriving','in_progress')
  ) then
    raise exception 'Complete or resolve the active trip before changing availability' using errcode = '55000';
  end if;

  if p_available then
    if not exists (
      select 1 from public.driver_vehicles
      where driver_user_id = v_user_id
        and verification_status = 'approved'
        and is_active = true
    ) then
      raise exception 'At least one approved active vehicle is required' using errcode = '42501';
    end if;

    select balance_minor into v_balance
    from public.driver_wallets
    where driver_user_id = v_user_id
    for update;

    if coalesce(v_balance, 0) <= 0 then
      raise exception 'A positive OBER wallet balance is required' using errcode = '23514';
    end if;

    if not exists (
      select 1 from public.driver_live_locations
      where driver_user_id = v_user_id
        and recorded_at >= now() - interval '90 seconds'
    ) then
      raise exception 'A recent GPS location is required to go online' using errcode = '22023';
    end if;

    update public.driver_profiles
      set availability_status = 'available', updated_at = now()
    where user_id = v_user_id;
  else
    update public.driver_profiles
      set availability_status = 'offline', updated_at = now()
    where user_id = v_user_id;
  end if;

  return jsonb_build_object('available', p_available, 'availability_status', case when p_available then 'available' else 'offline' end);
end;
$function$;

revoke all on function public.ober_set_driver_availability(boolean) from public, anon;
grant execute on function public.ober_set_driver_availability(boolean) to authenticated;
