-- Driver final submission and admin-only vehicle service category correction.
-- Uses existing application states; driver_profiles remains pending until the existing approval workflow approves it.

create or replace function public.ober_submit_driver_application_for_review()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user_id uuid := auth.uid();
  v_application public.driver_applications%rowtype;
  v_missing text[];
begin
  if v_user_id is null then
    raise exception 'Debes iniciar sesión para enviar tu expediente.' using errcode = '42501';
  end if;

  if not exists (select 1 from public.driver_profiles where user_id = v_user_id) then
    raise exception 'Primero debes completar tu solicitud de conductor.' using errcode = 'P0002';
  end if;

  if not exists (select 1 from public.driver_vehicles where driver_user_id = v_user_id) then
    raise exception 'Registra primero tu vehículo.' using errcode = '22023';
  end if;

  select array_agg(required.document_type)
    into v_missing
  from (values
    ('identity_front'),('identity_back'),('driver_license'),('vehicle_registration'),
    ('vehicle_insurance'),('vehicle_inspection'),('vehicle_front'),('vehicle_back'),
    ('vehicle_side'),('vehicle_interior'),('driver_profile_photo'),('driver_cover_photo')
  ) as required(document_type)
  where not exists (
    select 1 from public.driver_documents d
    where d.driver_user_id = v_user_id
      and d.document_type = required.document_type
      and d.status in ('pending','approved')
      and (d.expires_at is null or d.expires_at >= current_date)
  );

  if coalesce(cardinality(v_missing),0) > 0 then
    raise exception 'Faltan documentos o fotografías vigentes: %', array_to_string(v_missing, ', ') using errcode = '22023';
  end if;

  select * into v_application
  from public.driver_applications
  where user_id = v_user_id
    and status in ('pending','under_review')
  order by submitted_at desc
  limit 1
  for update;

  if not found then
    raise exception 'No se encontró una solicitud pendiente para enviar a revisión.' using errcode = 'P0002';
  end if;

  update public.driver_applications
  set status = 'under_review'
  where id = v_application.id;

  update public.driver_profiles
  set availability_status = 'offline', updated_at = now()
  where user_id = v_user_id
    and onboarding_status <> 'approved';

  return jsonb_build_object('application_id',v_application.id,'status','under_review');
end;
$$;
revoke all on function public.ober_submit_driver_application_for_review() from public, anon;
grant execute on function public.ober_submit_driver_application_for_review() to authenticated;

create or replace function public.ober_admin_update_driver_vehicle_category(
  p_driver_user_id uuid,
  p_vehicle_id uuid,
  p_service_code text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_vehicle public.driver_vehicles%rowtype;
  v_previous_service text;
begin
  if auth.uid() is null or not public.ober_is_admin() then
    raise exception 'Solo administración puede cambiar la categoría del vehículo.' using errcode = '42501';
  end if;
  if p_driver_user_id is null or p_vehicle_id is null or p_service_code is null then
    raise exception 'Selecciona el conductor, vehículo y categoría.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.service_types st
    where st.code = p_service_code and st.is_enabled = true
  ) then
    raise exception 'La categoría seleccionada no está habilitada en el sistema.' using errcode = '22023';
  end if;

  select * into v_vehicle
  from public.driver_vehicles
  where id = p_vehicle_id and driver_user_id = p_driver_user_id
  for update;
  if not found then
    raise exception 'El vehículo no pertenece al conductor seleccionado.' using errcode = '42501';
  end if;

  v_previous_service := v_vehicle.service_code;
  update public.driver_vehicles
  set service_code = p_service_code, updated_at = now()
  where id = p_vehicle_id and driver_user_id = p_driver_user_id;

  update public.driver_applications
  set requested_service = p_service_code
  where id = (
    select a.id from public.driver_applications a
    where a.user_id = p_driver_user_id
    order by a.submitted_at desc
    limit 1
  );

  if v_previous_service is distinct from p_service_code then
    insert into public.driver_assistance_audit(
      driver_user_id, vehicle_id, actor_user_id, actor_role, action, details
    ) values (
      p_driver_user_id, p_vehicle_id, auth.uid(), 'admin', 'profile_updated',
      jsonb_build_object('changed_fields',jsonb_build_array('vehicle_service_category'),
        'previous_service_code',v_previous_service,'service_code',p_service_code)
    );
  end if;

  return jsonb_build_object(
    'driver_user_id',p_driver_user_id,
    'vehicle_id',p_vehicle_id,
    'previous_service_code',v_previous_service,
    'service_code',p_service_code
  );
end;
$$;
revoke all on function public.ober_admin_update_driver_vehicle_category(uuid,uuid,text) from public, anon;
grant execute on function public.ober_admin_update_driver_vehicle_category(uuid,uuid,text) to authenticated;
