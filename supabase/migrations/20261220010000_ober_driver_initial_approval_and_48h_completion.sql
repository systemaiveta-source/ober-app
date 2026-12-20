-- Ober: approve the short initial driver application and enforce a 48-hour file-completion window.
-- The initial application requires an approved vehicle record plus approved front/side vehicle photos.
-- All remaining documents stay required; only driver_profile_photo and vehicle_interior are excluded.
alter table public.driver_profiles
  add column if not exists initial_approved_at timestamptz,
  add column if not exists completion_deadline_at timestamptz,
  add column if not exists completion_completed_at timestamptz;

create or replace function public.ober_driver_completion_is_complete(p_driver_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select not exists (
    select 1
    from (values
      ('identity_front'), ('identity_back'), ('driver_license'),
      ('vehicle_registration'), ('vehicle_insurance'), ('vehicle_inspection'),
      ('vehicle_front'), ('vehicle_back'), ('vehicle_side'), ('driver_cover_photo')
    ) required(document_type)
    left join lateral (
      select d.status, d.expires_at
      from public.driver_documents d
      where d.driver_user_id = p_driver_user_id
        and d.document_type = required.document_type
      order by d.created_at desc, d.id desc
      limit 1
    ) latest on true
    where latest.status is null
       or latest.status not in ('pending','approved')
       or (latest.expires_at is not null and latest.expires_at < current_date)
  );
$$;
revoke all on function public.ober_driver_completion_is_complete(uuid) from public, anon;
grant execute on function public.ober_driver_completion_is_complete(uuid) to service_role;

-- Approval of the initial application does not wait for the remaining file.
create or replace function public.ober_validate_driver_approval()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if new.onboarding_status = 'approved'
     and old.onboarding_status is distinct from 'approved' then
    if not exists (
      select 1
      from public.driver_vehicles v
      where v.driver_user_id = new.user_id
        and nullif(btrim(v.make), '') is not null
        and nullif(btrim(v.model), '') is not null
        and v.model_year between 1900 and extract(year from now())::integer + 1
        and nullif(btrim(v.color), '') is not null
        and nullif(btrim(v.registration_number), '') is not null
    ) then
      raise exception 'El registro inicial necesita placa, marca, modelo, año y color del vehículo.' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.driver_documents d
      where d.driver_user_id = new.user_id and d.document_type = 'vehicle_front'
        and d.status = 'approved' and (d.expires_at is null or d.expires_at >= current_date)
    ) or not exists (
      select 1 from public.driver_documents d
      where d.driver_user_id = new.user_id and d.document_type = 'vehicle_side'
        and d.status = 'approved' and (d.expires_at is null or d.expires_at >= current_date)
    ) then
      raise exception 'Las fotografías frontal y lateral del vehículo deben estar revisadas y aprobadas.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

-- Keep the existing admin-only review authority; activation also approves the vehicle
-- submitted with the short application and starts the 48-hour clock exactly once.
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
  v_profile public.driver_profiles%rowtype;
  v_vehicle_id uuid;
begin
  if not public.ober_is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_status not in ('approved','rejected','under_review') then
    raise exception 'Invalid application decision' using errcode = '22023';
  end if;
  select * into v_application
  from public.driver_applications where id = p_application_id for update;
  if not found then raise exception 'Driver application not found' using errcode = 'P0002'; end if;
  select * into v_profile from public.driver_profiles where user_id = v_application.user_id for update;
  if not found then raise exception 'Driver profile not found' using errcode = 'P0002'; end if;

  if p_status = 'approved' then
    select v.id into v_vehicle_id
    from public.driver_vehicles v
    where v.driver_user_id = v_application.user_id
      and nullif(btrim(v.make), '') is not null
      and nullif(btrim(v.model), '') is not null
      and v.model_year between 1900 and extract(year from now())::integer + 1
      and nullif(btrim(v.color), '') is not null
      and nullif(btrim(v.registration_number), '') is not null
    order by v.created_at desc limit 1 for update;
    if v_vehicle_id is null then
      raise exception 'El conductor todavía no ha registrado su vehículo.' using errcode = '23514';
    end if;
    update public.driver_vehicles
      set verification_status = 'approved', is_active = true, updated_at = now()
    where id = v_vehicle_id;
    update public.driver_profiles
      set onboarding_status = 'approved',
          availability_status = 'offline',
          moderation_reason = null,
          initial_approved_at = coalesce(initial_approved_at, now()),
          completion_deadline_at = coalesce(completion_deadline_at, now() + interval '48 hours'),
          completion_completed_at = case
            when public.ober_driver_completion_is_complete(user_id) then coalesce(completion_completed_at, now())
            else completion_completed_at end,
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

  update public.driver_applications
    set status = p_status,
        reviewed_at = case when p_status = 'under_review' then null else now() end,
        reviewed_by = case when p_status = 'under_review' then null else auth.uid() end
  where id = p_application_id;

  return jsonb_build_object(
    'application_id', p_application_id,
    'driver_user_id', v_application.user_id,
    'status', p_status,
    'completion_deadline_at', (select completion_deadline_at from public.driver_profiles where user_id = v_application.user_id)
  );
end;
$$;
revoke all on function public.ober_admin_review_driver_application(uuid,text,text) from public, anon;
grant execute on function public.ober_admin_review_driver_application(uuid,text,text) to authenticated;

-- A driver who finishes the file keeps the already-approved account active.
create or replace function public.ober_driver_submit_file_for_review()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user_id uuid := auth.uid();
  v_application public.driver_applications%rowtype;
  v_deadline timestamptz;
begin
  if v_user_id is null then raise exception 'Debes iniciar sesión para enviar tu expediente.' using errcode = '42501'; end if;
  perform public.ober_enforce_driver_completion_deadlines();
  select * into v_application from public.driver_applications
  where user_id = v_user_id order by submitted_at desc limit 1 for update;
  if not found then raise exception 'No encontramos una solicitud de conductor para esta cuenta.' using errcode = 'P0002'; end if;
  select completion_deadline_at into v_deadline from public.driver_profiles where user_id = v_user_id for update;
  if v_application.status = 'suspended' then raise exception 'La cuenta está suspendida. Contacta a soporte de Ober.' using errcode = '55000'; end if;
  if not public.ober_driver_completion_is_complete(v_user_id) then
    raise exception 'Todavía faltan documentos por enviar o corregir. Conserva tu plazo de 48 horas.' using errcode = '23514';
  end if;
  update public.driver_profiles
    set completion_completed_at = coalesce(completion_completed_at, now()), updated_at = now()
  where user_id = v_user_id;
  -- Do not return an approved driver to pending review or disconnect them.
  if v_application.status <> 'approved' then
    update public.driver_applications
      set status = 'under_review', admin_review_note = null, documents_requested_at = null,
          reviewed_at = null, reviewed_by = null
    where id = v_application.id;
    update public.driver_profiles
      set onboarding_status = 'pending', availability_status = 'offline',
          moderation_reason = null, updated_at = now()
    where user_id = v_user_id;
  end if;
  return jsonb_build_object('application_id', v_application.id,
    'status', v_application.status, 'complete', true, 'completion_deadline_at', v_deadline);
end;
$$;
revoke all on function public.ober_driver_submit_file_for_review() from public, anon;
grant execute on function public.ober_driver_submit_file_for_review() to authenticated;

-- This runs periodically even when a driver has closed the app.
create or replace function public.ober_enforce_driver_completion_deadlines()
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_suspended integer := 0;
  v_restored integer := 0;
begin
  -- If a driver completes the file after suspension, restore the approved
  -- account automatically but keep it offline until the driver reconnects.
  with restored as (
    update public.driver_profiles dp
       set onboarding_status = 'approved',
           availability_status = 'offline',
           moderation_reason = null,
           suspended_at = null,
           suspended_by = null,
           completion_completed_at = coalesce(dp.completion_completed_at, now()),
           updated_at = now()
     where dp.onboarding_status = 'suspended'
       and dp.moderation_reason = 'Plazo de 48 horas vencido: expediente documental incompleto.'
       and dp.archived_at is null
       and dp.completion_deadline_at is not null
       and public.ober_driver_completion_is_complete(dp.user_id)
     returning dp.user_id
  )
  update public.driver_applications a
     set status = 'approved', reviewed_at = now(), reviewed_by = null
   where a.user_id in (select user_id from restored)
     and a.id = (select latest.id from public.driver_applications latest
                 where latest.user_id = a.user_id order by latest.submitted_at desc limit 1);
  get diagnostics v_restored = row_count;

  -- Mark an on-time completed file so the app can remove the deadline notice.
  update public.driver_profiles dp
     set completion_completed_at = coalesce(dp.completion_completed_at, now()),
         updated_at = now()
   where dp.onboarding_status = 'approved'
     and dp.completion_deadline_at is not null
     and dp.completion_completed_at is null
     and public.ober_driver_completion_is_complete(dp.user_id);

  with expired as (
    update public.driver_profiles dp
       set onboarding_status = 'suspended',
           availability_status = 'paused',
           moderation_reason = 'Plazo de 48 horas vencido: expediente documental incompleto.',
           suspended_at = coalesce(dp.suspended_at, now()),
           suspended_by = null,
           updated_at = now()
     where dp.onboarding_status = 'approved'
       and dp.archived_at is null
       and dp.completion_deadline_at is not null
       and dp.completion_deadline_at <= now()
       and dp.completion_completed_at is null
       and not public.ober_driver_completion_is_complete(dp.user_id)
     returning dp.user_id
  )
  update public.driver_applications a
     set status = 'suspended', reviewed_at = now(), reviewed_by = null
   where a.user_id in (select user_id from expired)
     and a.id = (select latest.id from public.driver_applications latest
                 where latest.user_id = a.user_id order by latest.submitted_at desc limit 1);
  get diagnostics v_suspended = row_count;
  return v_suspended + v_restored;
end;
$$;
revoke all on function public.ober_enforce_driver_completion_deadlines() from public, anon, authenticated;
grant execute on function public.ober_enforce_driver_completion_deadlines() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'ober-driver-completion-deadlines') then
      perform cron.unschedule((select jobid from cron.job where jobname = 'ober-driver-completion-deadlines' limit 1));
    end if;
    perform cron.schedule(
      'ober-driver-completion-deadlines',
      '* * * * *',
      'select public.ober_enforce_driver_completion_deadlines();'
    );
  end if;
end;
$$;


-- Enforce the deadline immediately before ride/delivery dispatch, not only on
-- the periodic worker or when the driver next opens the app.
create or replace function private.ober_enforce_driver_deadlines_before_dispatch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.ober_enforce_driver_completion_deadlines();
  return new;
end;
$$;
revoke all on function private.ober_enforce_driver_deadlines_before_dispatch() from public, anon, authenticated;

drop trigger if exists ober_enforce_driver_deadlines_before_ride on public.ride_requests;
create trigger ober_enforce_driver_deadlines_before_ride
before insert on public.ride_requests
for each row execute function private.ober_enforce_driver_deadlines_before_dispatch();

drop trigger if exists ober_enforce_driver_deadlines_before_delivery on public.external_delivery_orders;
create trigger ober_enforce_driver_deadlines_before_delivery
before insert on public.external_delivery_orders
for each row execute function private.ober_enforce_driver_deadlines_before_dispatch();


-- Local-currency top-ups remain available during the 48-hour completion window.
-- The approved account and approved initial vehicle are still mandatory.
create or replace function public.ober_driver_submit_wallet_topup(
  p_payment_method_id uuid, p_amount_minor bigint, p_currency_code text, p_proof_path text
) returns uuid
language plpgsql
security definer
set search_path = public, auth, storage
as $$
declare
  v_user_id uuid := auth.uid();
  v_request_id uuid;
  v_method public.platform_payment_methods%rowtype;
  v_driver_country character(2);
  v_country_currency text;
begin
  if v_user_id is null then raise exception 'Debes iniciar sesión nuevamente.'; end if;
  perform public.ober_enforce_driver_completion_deadlines();

  select dp.country_code into v_driver_country
  from public.driver_profiles dp
  where dp.user_id = v_user_id
    and dp.onboarding_status = 'approved'
    and dp.archived_at is null;
  if not found or v_driver_country is null then
    raise exception 'Tu perfil de conductor todavía no ha sido aprobado por Ober.' using errcode = '23514';
  end if;

  select c.default_currency_code into v_country_currency
  from public.countries c
  where c.code = v_driver_country and c.is_enabled = true;
  if not found or upper(v_country_currency) <> upper(coalesce(p_currency_code,'')) then
    raise exception 'La moneda de la recarga no corresponde al país registrado del conductor.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.driver_vehicles v
    where v.driver_user_id = v_user_id
      and v.verification_status = 'approved' and v.is_active = true
  ) then
    raise exception 'Tu vehículo todavía no ha sido aprobado y activado por Ober.' using errcode = '23514';
  end if;

  if p_proof_path is null or btrim(p_proof_path) = '' or split_part(p_proof_path, '/', 1) <> v_user_id::text then
    raise exception 'El comprobante no pertenece a tu cuenta. Vuelve a adjuntarlo.';
  end if;
  if p_amount_minor is null or p_amount_minor < 100 then
    raise exception 'La recarga mínima es 1 unidad monetaria.';
  end if;
  if p_currency_code is null or length(btrim(p_currency_code)) <> 3 then
    raise exception 'La moneda de recarga no es válida.';
  end if;

  select * into v_method
  from public.platform_payment_methods
  where id = p_payment_method_id
    and is_active = true
    and country_code = v_driver_country
    and upper(currency_code) = upper(v_country_currency);
  if not found then
    raise exception 'No hay un método de pago activo para tu país y moneda. Contacta con administración.';
  end if;

  if not exists (
    select 1 from storage.objects
    where bucket_id = 'ober-driver-private' and name = p_proof_path
  ) then
    raise exception 'No encontramos el comprobante cargado. Adjunta el archivo nuevamente.';
  end if;

  insert into public.wallet_topup_requests(
    driver_user_id, payment_method_id, country_code, amount_minor, currency_code, proof_path, status
  ) values (
    v_user_id, p_payment_method_id, v_driver_country, p_amount_minor,
    upper(btrim(p_currency_code)), p_proof_path, 'pending'
  ) returning id into v_request_id;
  return v_request_id;
end;
$$;
revoke all on function public.ober_driver_submit_wallet_topup(uuid,bigint,text,text) from public;
grant execute on function public.ober_driver_submit_wallet_topup(uuid,bigint,text,text) to authenticated;

-- Route every administrative approval entry point through the same initial-review
-- workflow so the 48-hour timestamp cannot be skipped by a legacy admin action.
create or replace function public.ober_admin_set_driver_status(
  p_driver_user_id uuid, p_status text, p_reason text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare v_application_id uuid;
begin
  if not public.ober_is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_status not in ('pending','approved','rejected','suspended') then
    raise exception 'Invalid driver status' using errcode = '22023';
  end if;
  if p_status = 'approved' then
    select id into v_application_id
    from public.driver_applications
    where user_id = p_driver_user_id
    order by submitted_at desc limit 1;
    if v_application_id is null then raise exception 'Driver application not found' using errcode = 'P0002'; end if;
    return public.ober_admin_review_driver_application(v_application_id, 'approved', p_reason);
  end if;
  update public.driver_profiles set onboarding_status = p_status,
    availability_status = case when p_status = 'suspended' then 'paused' else availability_status end,
    moderation_reason = p_reason,
    suspended_at = case when p_status = 'suspended' then now() else null end,
    suspended_by = case when p_status = 'suspended' then auth.uid() else null end,
    updated_at = now()
  where user_id = p_driver_user_id;
  if not found then raise exception 'Driver not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('driver_user_id', p_driver_user_id, 'status', p_status);
end;
$$;
revoke all on function public.ober_admin_set_driver_status(uuid,text,text) from public, anon;
grant execute on function public.ober_admin_set_driver_status(uuid,text,text) to authenticated;


-- Preserve the existing self-service privilege guard while allowing trusted
-- SECURITY DEFINER workflows (admin review and the deadline worker) to update
-- moderation fields even when the caller's JWT belongs to the affected driver.
create or replace function public.ober_guard_driver_profile_privileges()
returns trigger
language plpgsql
set search_path = public, auth
as $$
begin
  if auth.uid() = new.user_id and current_user not in ('postgres','service_role') then
    if tg_op = 'INSERT' and (
      new.onboarding_status <> 'pending' or new.availability_status <> 'offline'
      or new.rating <> 5.00 or new.completed_trips <> 0
    ) then
      raise exception 'Driver approval and performance fields are controlled by Ober' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and (
      new.onboarding_status is distinct from old.onboarding_status
      or new.rating is distinct from old.rating
      or new.completed_trips is distinct from old.completed_trips
      or new.suspended_at is distinct from old.suspended_at
      or new.suspended_by is distinct from old.suspended_by
      or new.moderation_reason is distinct from old.moderation_reason
    ) then
      raise exception 'Driver approval and moderation are controlled by Ober administration' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.ober_guard_driver_profile_privileges() from public, anon, authenticated;


-- If an administrator rejects a file after it was submitted, reopen the
-- completion requirement so the original 48-hour deadline remains meaningful.
create or replace function public.ober_review_driver_document(
  p_document_id uuid, p_status text, p_reason text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare v_driver_user_id uuid;
begin
  if not public.ober_is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_status not in ('approved','rejected') then raise exception 'Invalid review status' using errcode = '22023'; end if;
  select driver_user_id into v_driver_user_id
  from public.driver_documents where id = p_document_id for update;
  if v_driver_user_id is null then raise exception 'Document not found' using errcode = 'P0002'; end if;
  update public.driver_documents
     set status = p_status, rejection_reason = p_reason,
         reviewed_at = now(), reviewed_by = auth.uid(), updated_at = now()
   where id = p_document_id;
  if p_status = 'rejected' then
    update public.driver_profiles
       set completion_completed_at = null, updated_at = now()
     where user_id = v_driver_user_id
       and completion_deadline_at is not null
       and not public.ober_driver_completion_is_complete(v_driver_user_id);
  elsif public.ober_driver_completion_is_complete(v_driver_user_id) then
    update public.driver_profiles
       set completion_completed_at = coalesce(completion_completed_at, now()), updated_at = now()
     where user_id = v_driver_user_id and completion_deadline_at is not null;
  end if;
  return jsonb_build_object('document_id', p_document_id, 'status', p_status);
end;
$$;
revoke all on function public.ober_review_driver_document(uuid,text,text) from public, anon;
grant execute on function public.ober_review_driver_document(uuid,text,text) to authenticated;
