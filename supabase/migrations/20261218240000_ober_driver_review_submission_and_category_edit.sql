-- Persist the driver's explicit file submission and allow authorized admins to correct
-- the service category on the driver's existing vehicle record.
create or replace function public.ober_driver_submit_file_for_review()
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
  select * into v_application
  from public.driver_applications
  where user_id = v_user_id
  order by submitted_at desc
  limit 1
  for update;
  if not found then
    raise exception 'No encontramos una solicitud de conductor para esta cuenta.' using errcode = 'P0002';
  end if;
  if v_application.status in ('approved','suspended') then
    raise exception 'Esta solicitud ya no admite un nuevo envío.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.driver_vehicles where driver_user_id = v_user_id) then
    raise exception 'Primero registra el vehículo que utilizarás.' using errcode = '23514';
  end if;
  select array_agg(required.document_type order by required.document_type)
  into v_missing
  from (values
    ('identity_front'), ('identity_back'), ('driver_license'),
    ('vehicle_registration'), ('vehicle_insurance'), ('vehicle_inspection'),
    ('vehicle_front'), ('vehicle_back'), ('vehicle_side'), ('vehicle_interior'),
    ('driver_profile_photo'), ('driver_cover_photo')
  ) as required(document_type)
  left join lateral (
    select d.status, d.expires_at
    from public.driver_documents d
    where d.driver_user_id = v_user_id
      and d.document_type = required.document_type
    order by d.created_at desc, d.id desc
    limit 1
  ) latest on true
  where latest.status is null
     or latest.status not in ('pending','approved')
     or (latest.expires_at is not null and latest.expires_at < current_date);
  if coalesce(cardinality(v_missing),0) > 0 then
    raise exception 'Faltan documentos por enviar o corregir: %', array_to_string(v_missing, ', ')
      using errcode = '23514';
  end if;
  update public.driver_applications
  set status = 'under_review',
      admin_review_note = null,
      documents_requested_at = null,
      reviewed_at = null,
      reviewed_by = null
  where id = v_application.id;
  update public.driver_profiles
  set onboarding_status = 'pending',
      availability_status = 'offline',
      moderation_reason = null,
      updated_at = now()
  where user_id = v_user_id;
  return jsonb_build_object('application_id', v_application.id, 'status', 'under_review',
    'message', 'El expediente fue enviado a revisión administrativa.');
end;
$$;
revoke all on function public.ober_driver_submit_file_for_review() from public, anon;
grant execute on function public.ober_driver_submit_file_for_review() to authenticated;

create or replace function public.ober_admin_update_driver_vehicle_category(
  p_driver_user_id uuid, p_vehicle_id uuid, p_service_code text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_country_code char(2);
  v_city_id uuid;
  v_old_service_code text;
begin
  if auth.uid() is null then
    raise exception 'Debes iniciar sesión.' using errcode = '42501';
  end if;
  select dp.country_code, dp.city_id, v.service_code
  into v_country_code, v_city_id, v_old_service_code
  from public.driver_profiles dp
  join public.driver_vehicles v on v.driver_user_id = dp.user_id and v.id = p_vehicle_id
  where dp.user_id = p_driver_user_id
  for update of v;
  if not found then
    raise exception 'El vehículo no pertenece a este conductor.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.role in ('super_admin','country_admin','city_admin')
      and (ur.role = 'super_admin' or ur.country_code is null or ur.country_code = v_country_code)
      and (ur.role = 'super_admin' or ur.city_id is null or ur.city_id = v_city_id)
  ) then
    raise exception 'Solo administración autorizada puede cambiar la categoría de este vehículo.' using errcode = '42501';
  end if;
  if p_service_code is null or not exists (
    select 1 from public.service_types st where st.code = p_service_code and st.is_enabled = true
  ) then
    raise exception 'Selecciona una categoría de servicio configurada y habilitada.' using errcode = '22023';
  end if;
  update public.driver_vehicles set service_code = p_service_code, updated_at = now()
  where id = p_vehicle_id and driver_user_id = p_driver_user_id;
  update public.driver_applications set requested_service = p_service_code
  where id = (
    select a.id from public.driver_applications a
    where a.user_id = p_driver_user_id order by a.submitted_at desc limit 1
  );
  if v_old_service_code is distinct from p_service_code then
    insert into public.driver_assistance_audit(driver_user_id, vehicle_id, actor_user_id, actor_role, action, details)
    values (p_driver_user_id, p_vehicle_id, auth.uid(), 'admin', 'profile_updated',
      jsonb_build_object('changed_fields', jsonb_build_array('service_code'),
        'previous_service_code', v_old_service_code, 'service_code', p_service_code));
  end if;
  return jsonb_build_object('driver_user_id', p_driver_user_id, 'vehicle_id', p_vehicle_id,
    'previous_service_code', v_old_service_code, 'service_code', p_service_code);
end;
$$;
revoke all on function public.ober_admin_update_driver_vehicle_category(uuid,uuid,text) from public, anon;
grant execute on function public.ober_admin_update_driver_vehicle_category(uuid,uuid,text) to authenticated;
