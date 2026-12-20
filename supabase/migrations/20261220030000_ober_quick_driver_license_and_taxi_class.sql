-- Initial driver registration: license number and administrator-controlled Taxi class.
alter table public.driver_profiles
  add column if not exists license_number text;

create or replace function public.ober_driver_save_initial_license_number(p_license_number text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if auth.uid() is null then raise exception 'Debes iniciar sesión.' using errcode='42501'; end if;
  if length(btrim(coalesce(p_license_number,''))) < 4 or length(btrim(p_license_number)) > 40 then
    raise exception 'El número de licencia no es válido.' using errcode='22023';
  end if;
  update public.driver_profiles
     set license_number = btrim(p_license_number), updated_at = now()
   where user_id = auth.uid();
  if not found then raise exception 'No encontramos tu perfil de conductor.' using errcode='P0002'; end if;
  return jsonb_build_object('saved', true);
end;
$$;
revoke all on function public.ober_driver_save_initial_license_number(text) from public, anon;
grant execute on function public.ober_driver_save_initial_license_number(text) to authenticated;

create or replace function public.ober_admin_set_driver_taxi_category(
  p_vehicle_id uuid, p_vehicle_category text
) returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare v_driver_user_id uuid;
begin
  if auth.uid() is null or not public.ober_is_admin() then
    raise exception 'Solo administración autorizada puede asignar la categoría.' using errcode='42501';
  end if;
  if p_vehicle_category not in ('economico','estandar','comfort','xl','premium') then
    raise exception 'La categoría Taxi no es válida.' using errcode='22023';
  end if;
  update public.driver_vehicles
     set vehicle_category = p_vehicle_category, updated_at = now()
   where id = p_vehicle_id and service_code = 'taxi'
   returning driver_user_id into v_driver_user_id;
  if v_driver_user_id is null then raise exception 'No encontramos el vehículo Taxi.' using errcode='P0002'; end if;
  insert into public.driver_assistance_audit(driver_user_id, vehicle_id, actor_user_id, actor_role, action, details)
  values (v_driver_user_id, p_vehicle_id, auth.uid(), 'admin', 'profile_updated',
    jsonb_build_object('changed_fields', jsonb_build_array('vehicle_category'), 'vehicle_category', p_vehicle_category));
  return jsonb_build_object('vehicle_id',p_vehicle_id,'driver_user_id',v_driver_user_id,'vehicle_category',p_vehicle_category);
end;
$$;
revoke all on function public.ober_admin_set_driver_taxi_category(uuid,text) from public, anon;
grant execute on function public.ober_admin_set_driver_taxi_category(uuid,text) to authenticated;
