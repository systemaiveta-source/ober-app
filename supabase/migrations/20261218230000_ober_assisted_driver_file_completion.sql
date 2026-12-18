-- OBER: administration / support can complete a driver's file on the driver's behalf.
-- Additive only: no existing table, column, policy or function is changed or dropped.
-- * Documents uploaded on behalf of a driver always start as 'pending'; approval keeps
--   using ober_review_driver_document (administrators only).
-- * support_agent may assist, but gains no review, activation, role, wallet or
--   commission permission and no direct table access: everything goes through the
--   security-definer functions below.
-- * Every assisted action is recorded in driver_assistance_audit (who, when, what kind
--   of change). Field values and file contents are never copied into the audit.

create table if not exists public.driver_assistance_audit (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  driver_user_id uuid not null references public.driver_profiles(user_id) on delete cascade,
  actor_user_id uuid not null references auth.users(id),
  actor_role text not null check (actor_role in ('admin','support')),
  action text not null check (action in ('document_uploaded','profile_updated','vehicle_updated')),
  document_id uuid references public.driver_documents(id) on delete set null,
  vehicle_id uuid references public.driver_vehicles(id) on delete set null,
  document_type text,
  changed_fields text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists driver_assistance_audit_driver_idx
  on public.driver_assistance_audit(driver_user_id, created_at desc);
create index if not exists driver_assistance_audit_document_idx
  on public.driver_assistance_audit(document_id);
alter table public.driver_assistance_audit enable row level security;
-- No policies and no grants: the history is only readable through ober_assist_get_driver.
revoke all on public.driver_assistance_audit from public, anon, authenticated;
grant all on public.driver_assistance_audit to service_role;

-- 'admin' for the existing administrator roles, 'support' for a support_agent whose
-- role scope (country / city, null = every market) covers the driver, otherwise null.
create or replace function public.ober_driver_assist_role(p_driver_user_id uuid)
returns text language plpgsql stable security definer set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
  v_driver public.driver_profiles%rowtype;
begin
  if v_uid is null or p_driver_user_id is null then return null; end if;
  select * into v_driver from public.driver_profiles where user_id = p_driver_user_id;
  if not found then return null; end if;
  if public.ober_is_admin() then return 'admin'; end if;
  -- A support agent can never assist their own driver file.
  if v_uid = p_driver_user_id then return null; end if;
  if exists (
    select 1 from public.user_roles ur
    where ur.user_id = v_uid and ur.role = 'support_agent'
      and (ur.country_code is null or ur.country_code = v_driver.country_code)
      and (ur.city_id is null or ur.city_id = v_driver.city_id)
  ) then return 'support'; end if;
  return null;
end;
$$;
revoke all on function public.ober_driver_assist_role(uuid) from public, anon;
grant execute on function public.ober_driver_assist_role(uuid) to authenticated;

-- Storage helpers. Assisted uploads live in <driver_user_id>/asistido/<file>.
create or replace function public.ober_driver_assist_can_upload_file(p_name text)
returns boolean language plpgsql stable security definer set search_path = public, auth
as $$
declare v_folder text := split_part(coalesce(p_name,''), '/', 1);
begin
  if split_part(coalesce(p_name,''), '/', 2) <> 'asistido' or split_part(p_name, '/', 3) = '' or split_part(p_name, '/', 4) <> '' then return false; end if;
  if v_folder !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then return false; end if;
  return public.ober_driver_assist_role(v_folder::uuid) is not null;
end;
$$;
revoke all on function public.ober_driver_assist_can_upload_file(text) from public, anon;
grant execute on function public.ober_driver_assist_can_upload_file(text) to authenticated;

-- Support may open assisted uploads and files registered as driver documents of a
-- driver in scope. Wallet top-up proofs are not driver documents and stay unreadable.
create or replace function public.ober_driver_assist_can_read_file(p_name text)
returns boolean language plpgsql stable security definer set search_path = public, auth
as $$
begin
  if public.ober_driver_assist_can_upload_file(p_name) then return true; end if;
  return exists (
    select 1 from public.driver_documents d
    where d.storage_path = p_name and public.ober_driver_assist_role(d.driver_user_id) is not null
  );
end;
$$;
revoke all on function public.ober_driver_assist_can_read_file(text) from public, anon;
grant execute on function public.ober_driver_assist_can_read_file(text) to authenticated;

-- The bucket stays private; these only add narrowly scoped staff access.
drop policy if exists "staff upload assisted driver files" on storage.objects;
create policy "staff upload assisted driver files" on storage.objects for insert to authenticated
with check (bucket_id = 'ober-driver-private' and public.ober_driver_assist_can_upload_file(name));
drop policy if exists "staff read assisted driver files" on storage.objects;
create policy "staff read assisted driver files" on storage.objects for select to authenticated
using (bucket_id = 'ober-driver-private' and public.ober_driver_assist_can_read_file(name));

-- Search for the support workspace (administrators use their existing panel lists).
create or replace function public.ober_assist_list_drivers(p_search text default null)
returns jsonb language plpgsql stable security definer set search_path = public, auth
as $$
declare
  v_search text := nullif(btrim(coalesce(p_search,'')), '');
  v_pattern text;
  v_result jsonb;
begin
  if auth.uid() is null or not (public.ober_is_admin() or exists (
    select 1 from public.user_roles ur where ur.user_id = auth.uid() and ur.role = 'support_agent'
  )) then
    raise exception 'No tienes permiso para asistir a conductores.' using errcode = '42501';
  end if;
  if v_search is not null then
    v_pattern := '%' || replace(replace(replace(left(v_search, 80), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) into v_result
  from (
    select dp.user_id, coalesce(app.legal_name, p.display_name) as name, dp.phone_number,
           dp.country_code, dp.onboarding_status, app.requested_service, dp.created_at
    from public.driver_profiles dp
    left join public.profiles p on p.id = dp.user_id
    left join lateral (
      select a.legal_name, a.requested_service from public.driver_applications a
      where a.user_id = dp.user_id order by a.submitted_at desc limit 1
    ) app on true
    where public.ober_driver_assist_role(dp.user_id) is not null
      and (v_pattern is null
        or coalesce(app.legal_name, p.display_name, '') ilike v_pattern
        or coalesce(dp.phone_number, '') ilike v_pattern
        or dp.user_id::text ilike v_pattern
        or exists (select 1 from public.driver_vehicles v where v.driver_user_id = dp.user_id and coalesce(v.registration_number,'') ilike v_pattern))
    order by dp.created_at desc
    limit 50
  ) x;
  return v_result;
end;
$$;
revoke all on function public.ober_assist_list_drivers(text) from public, anon;
grant execute on function public.ober_assist_list_drivers(text) to authenticated;

-- The driver's file as needed to assist: existing fields, document states and history.
create or replace function public.ober_assist_get_driver(p_driver_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, auth
as $$
declare
  v_role text := public.ober_driver_assist_role(p_driver_user_id);
  v_driver public.driver_profiles%rowtype;
begin
  if v_role is null then
    raise exception 'No tienes permiso para asistir a este conductor.' using errcode = '42501';
  end if;
  select * into v_driver from public.driver_profiles where user_id = p_driver_user_id;
  return jsonb_build_object(
    'role', v_role,
    'driver', jsonb_build_object('user_id', v_driver.user_id, 'country_code', v_driver.country_code,
      'onboarding_status', v_driver.onboarding_status, 'phone_number', v_driver.phone_number),
    'application', (select jsonb_build_object('id', a.id, 'legal_name', a.legal_name, 'requested_service', a.requested_service, 'status', a.status)
      from public.driver_applications a where a.user_id = p_driver_user_id order by a.submitted_at desc limit 1),
    'display_name', (select p.display_name from public.profiles p where p.id = p_driver_user_id),
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'service_code', v.service_code, 'vehicle_type', v.vehicle_type,
        'make', v.make, 'model', v.model, 'model_year', v.model_year, 'color', v.color,
        'registration_number', v.registration_number, 'verification_status', v.verification_status, 'is_active', v.is_active) order by v.created_at)
      from public.driver_vehicles v where v.driver_user_id = p_driver_user_id), '[]'::jsonb),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'document_type', d.document_type, 'status', d.status,
        'vehicle_id', d.vehicle_id, 'storage_path', d.storage_path, 'rejection_reason', d.rejection_reason,
        'expires_at', d.expires_at, 'created_at', d.created_at,
        'assisted', exists (select 1 from public.driver_assistance_audit au where au.document_id = d.id)) order by d.created_at desc)
      from public.driver_documents d where d.driver_user_id = p_driver_user_id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(to_jsonb(h) order by h.created_at desc) from (
        select au.id, au.action, au.actor_role, au.document_type, au.vehicle_id, au.changed_fields, au.created_at,
               coalesce(nullif(btrim(ap.display_name), ''), 'Equipo Ober') as actor_name
        from public.driver_assistance_audit au
        left join public.profiles ap on ap.id = au.actor_user_id
        where au.driver_user_id = p_driver_user_id
        order by au.created_at desc limit 50) h), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.ober_assist_get_driver(uuid) from public, anon;
grant execute on function public.ober_assist_get_driver(uuid) to authenticated;

-- Complete the driver's existing profile fields. null = leave unchanged.
create or replace function public.ober_assist_update_driver(
  p_request_id uuid, p_driver_user_id uuid, p_legal_name text default null, p_phone_number text default null
) returns jsonb language plpgsql security definer set search_path = public, auth
as $$
declare
  v_role text := public.ober_driver_assist_role(p_driver_user_id);
  v_name text := nullif(btrim(coalesce(p_legal_name,'')), '');
  v_phone text := nullif(btrim(coalesce(p_phone_number,'')), '');
  v_application public.driver_applications%rowtype;
  v_current_phone text;
  v_changed text[] := '{}';
begin
  if v_role is null then
    raise exception 'No tienes permiso para asistir a este conductor.' using errcode = '42501';
  end if;
  if p_request_id is null then raise exception 'Solicitud no válida.' using errcode = '22023'; end if;
  if exists (select 1 from public.driver_assistance_audit where request_id = p_request_id) then
    return jsonb_build_object('driver_user_id', p_driver_user_id, 'changed_fields', '[]'::jsonb, 'duplicate', true);
  end if;
  if v_name is not null and char_length(v_name) not between 3 and 160 then
    raise exception 'El nombre legal debe tener entre 3 y 160 caracteres.' using errcode = '22023';
  end if;
  if v_phone is not null and v_phone !~ '^\+?[0-9][0-9 ()-]{5,23}$' then
    raise exception 'Escribe un teléfono válido, con código de país.' using errcode = '22023';
  end if;

  if v_name is not null then
    select * into v_application from public.driver_applications
    where user_id = p_driver_user_id order by submitted_at desc limit 1 for update;
    if not found then
      raise exception 'El conductor no tiene una solicitud donde guardar el nombre legal.' using errcode = 'P0002';
    end if;
    if v_application.legal_name is distinct from v_name then
      update public.driver_applications set legal_name = v_name where id = v_application.id;
      v_changed := v_changed || 'legal_name';
    end if;
  end if;
  if v_phone is not null then
    select phone_number into v_current_phone from public.driver_profiles where user_id = p_driver_user_id for update;
    if v_current_phone is distinct from v_phone then
      update public.driver_profiles set phone_number = v_phone, updated_at = now() where user_id = p_driver_user_id;
      v_changed := v_changed || 'phone_number';
    end if;
  end if;

  if cardinality(v_changed) > 0 then
    insert into public.driver_assistance_audit(request_id, driver_user_id, actor_user_id, actor_role, action, changed_fields)
    values (p_request_id, p_driver_user_id, auth.uid(), v_role, 'profile_updated', v_changed);
  end if;
  return jsonb_build_object('driver_user_id', p_driver_user_id, 'changed_fields', to_jsonb(v_changed));
end;
$$;
revoke all on function public.ober_assist_update_driver(uuid,uuid,text,text) from public, anon;
grant execute on function public.ober_assist_update_driver(uuid,uuid,text,text) to authenticated;

-- Complete descriptive fields of a vehicle that already belongs to the driver.
-- Category, verification status and activation are not editable here.
create or replace function public.ober_assist_update_vehicle(
  p_request_id uuid, p_driver_user_id uuid, p_vehicle_id uuid,
  p_make text default null, p_model text default null, p_model_year integer default null,
  p_color text default null, p_registration_number text default null
) returns jsonb language plpgsql security definer set search_path = public, auth
as $$
declare
  v_role text := public.ober_driver_assist_role(p_driver_user_id);
  v_vehicle public.driver_vehicles%rowtype;
  v_make text := nullif(btrim(coalesce(p_make,'')), '');
  v_model text := nullif(btrim(coalesce(p_model,'')), '');
  v_color text := nullif(btrim(coalesce(p_color,'')), '');
  v_plate text := nullif(btrim(coalesce(p_registration_number,'')), '');
  v_changed text[] := '{}';
begin
  if v_role is null then
    raise exception 'No tienes permiso para asistir a este conductor.' using errcode = '42501';
  end if;
  if p_request_id is null then raise exception 'Solicitud no válida.' using errcode = '22023'; end if;
  if exists (select 1 from public.driver_assistance_audit where request_id = p_request_id) then
    return jsonb_build_object('vehicle_id', p_vehicle_id, 'changed_fields', '[]'::jsonb, 'duplicate', true);
  end if;
  select * into v_vehicle from public.driver_vehicles
  where id = p_vehicle_id and driver_user_id = p_driver_user_id for update;
  if not found then
    raise exception 'El vehículo no pertenece a este conductor.' using errcode = '42501';
  end if;
  if v_role = 'support' and v_vehicle.verification_status = 'approved' then
    raise exception 'Un vehículo ya aprobado solo puede ser modificado por administración.' using errcode = '42501';
  end if;
  if char_length(coalesce(v_make,'x')) > 80 or char_length(coalesce(v_model,'x')) > 80
     or char_length(coalesce(v_color,'x')) > 40 or char_length(coalesce(v_plate,'x')) > 32 then
    raise exception 'Alguno de los datos del vehículo es demasiado largo.' using errcode = '22023';
  end if;
  if p_model_year is not null and p_model_year not between 1950 and 2100 then
    raise exception 'El año del vehículo no es válido.' using errcode = '22023';
  end if;

  if v_make is not null and v_vehicle.make is distinct from v_make then v_changed := v_changed || 'make'; end if;
  if v_model is not null and v_vehicle.model is distinct from v_model then v_changed := v_changed || 'model'; end if;
  if p_model_year is not null and v_vehicle.model_year is distinct from p_model_year then v_changed := v_changed || 'model_year'; end if;
  if v_color is not null and v_vehicle.color is distinct from v_color then v_changed := v_changed || 'color'; end if;
  if v_plate is not null and v_vehicle.registration_number is distinct from v_plate then v_changed := v_changed || 'registration_number'; end if;

  if cardinality(v_changed) > 0 then
    begin
      update public.driver_vehicles set
        make = coalesce(v_make, make), model = coalesce(v_model, model),
        model_year = coalesce(p_model_year::smallint, model_year), color = coalesce(v_color, color),
        registration_number = coalesce(v_plate, registration_number), updated_at = now()
      where id = p_vehicle_id;
    exception when unique_violation then
      raise exception 'Esa placa ya está registrada en otro vehículo.' using errcode = '23505';
    end;
    insert into public.driver_assistance_audit(request_id, driver_user_id, actor_user_id, actor_role, action, vehicle_id, changed_fields)
    values (p_request_id, p_driver_user_id, auth.uid(), v_role, 'vehicle_updated', p_vehicle_id, v_changed);
  end if;
  return jsonb_build_object('vehicle_id', p_vehicle_id, 'changed_fields', to_jsonb(v_changed));
end;
$$;
revoke all on function public.ober_assist_update_vehicle(uuid,uuid,uuid,text,text,integer,text,text) from public, anon;
grant execute on function public.ober_assist_update_vehicle(uuid,uuid,uuid,text,text,integer,text,text) to authenticated;

-- Register a file already uploaded to <driver>/asistido/ as a pending driver document.
create or replace function public.ober_assist_register_document(
  p_request_id uuid, p_driver_user_id uuid, p_document_type text, p_storage_path text, p_vehicle_id uuid default null
) returns jsonb language plpgsql security definer set search_path = public, auth
as $$
declare
  v_role text := public.ober_driver_assist_role(p_driver_user_id);
  v_object jsonb;
  v_mime text;
  v_size bigint;
  v_document public.driver_documents%rowtype;
begin
  if v_role is null then
    raise exception 'No tienes permiso para asistir a este conductor.' using errcode = '42501';
  end if;
  if p_request_id is null then raise exception 'Solicitud no válida.' using errcode = '22023'; end if;
  if p_document_type is null or p_document_type not in (
    'identity_front','identity_back','driver_license','vehicle_registration','vehicle_insurance','vehicle_inspection',
    'vehicle_front','vehicle_back','vehicle_side','vehicle_interior','driver_profile_photo','driver_cover_photo') then
    raise exception 'El tipo de documento no es válido.' using errcode = '22023';
  end if;
  if p_storage_path is null or split_part(p_storage_path, '/', 1) <> p_driver_user_id::text
     or split_part(p_storage_path, '/', 2) <> 'asistido' or split_part(p_storage_path, '/', 3) = ''
     or split_part(p_storage_path, '/', 4) <> '' or position('..' in p_storage_path) > 0 then
    raise exception 'El archivo no corresponde a este conductor.' using errcode = '42501';
  end if;
  if p_vehicle_id is not null then
    if p_document_type not like 'vehicle\_%' then
      raise exception 'Este tipo de documento no se asocia a un vehículo.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.driver_vehicles v where v.id = p_vehicle_id and v.driver_user_id = p_driver_user_id) then
      raise exception 'El vehículo no pertenece a este conductor.' using errcode = '42501';
    end if;
  end if;

  -- Serialise by file so a double click or a retry can never create two documents.
  perform pg_advisory_xact_lock(hashtextextended(p_storage_path, 0));
  select * into v_document from public.driver_documents where storage_path = p_storage_path limit 1;
  if found then
    if v_document.driver_user_id <> p_driver_user_id then
      raise exception 'El archivo no corresponde a este conductor.' using errcode = '42501';
    end if;
    return jsonb_build_object('document_id', v_document.id, 'status', v_document.status, 'duplicate', true);
  end if;
  if exists (select 1 from public.driver_assistance_audit where request_id = p_request_id) then
    raise exception 'Esta carga ya fue registrada.' using errcode = '23505';
  end if;

  select to_jsonb(o) into v_object from storage.objects o
  where o.bucket_id = 'ober-driver-private' and o.name = p_storage_path;
  if v_object is null then
    raise exception 'El archivo no terminó de cargarse. Vuelve a adjuntarlo.' using errcode = 'P0002';
  end if;
  if coalesce(v_object->>'owner_id', v_object->>'owner') is distinct from auth.uid()::text then
    raise exception 'Solo puedes registrar archivos que tú mismo cargaste.' using errcode = '42501';
  end if;
  v_mime := lower(coalesce(v_object->'metadata'->>'mimetype', ''));
  v_size := nullif(v_object->'metadata'->>'size', '')::bigint;
  if p_document_type in ('driver_profile_photo','driver_cover_photo','vehicle_front','vehicle_side') then
    if v_mime not in ('image/jpeg','image/png','image/webp') then
      raise exception 'Esta fotografía debe ser JPG, PNG o WebP.' using errcode = '22023';
    end if;
  elsif v_mime not in ('image/jpeg','image/png','image/webp','application/pdf') then
    raise exception 'El archivo debe ser JPG, PNG, WebP o PDF.' using errcode = '22023';
  end if;
  if v_size is null or v_size <= 0 or v_size > 12582912 then
    raise exception 'El archivo debe pesar como máximo 12 MB y no estar vacío.' using errcode = '22023';
  end if;

  insert into public.driver_documents(driver_user_id, vehicle_id, document_type, storage_path, status)
  values (p_driver_user_id, p_vehicle_id, p_document_type, p_storage_path, 'pending')
  returning * into v_document;
  insert into public.driver_assistance_audit(request_id, driver_user_id, actor_user_id, actor_role, action, document_id, vehicle_id, document_type)
  values (p_request_id, p_driver_user_id, auth.uid(), v_role, 'document_uploaded', v_document.id, p_vehicle_id, p_document_type);
  return jsonb_build_object('document_id', v_document.id, 'status', v_document.status);
end;
$$;
revoke all on function public.ober_assist_register_document(uuid,uuid,text,text,uuid) from public, anon;
grant execute on function public.ober_assist_register_document(uuid,uuid,text,text,uuid) to authenticated;
