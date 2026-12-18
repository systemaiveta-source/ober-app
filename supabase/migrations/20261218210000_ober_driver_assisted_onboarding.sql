-- Assisted driver onboarding: scoped support uploads and auditable profile completion.
-- Support agents can only assist drivers in their assigned country/city. They cannot review
-- documents, approve vehicles, activate accounts, or access financial controls.

create table if not exists public.driver_assistance_audit (
  id uuid primary key default gen_random_uuid(),
  driver_user_id uuid not null references public.driver_profiles(user_id) on delete cascade,
  vehicle_id uuid references public.driver_vehicles(id) on delete set null,
  document_id uuid references public.driver_documents(id) on delete set null,
  actor_user_id uuid not null references auth.users(id),
  actor_role text not null check (actor_role in ('admin','support_agent')),
  action text not null check (action in ('profile_updated','document_uploaded')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists driver_assistance_audit_driver_idx
  on public.driver_assistance_audit(driver_user_id, created_at desc);
alter table public.driver_assistance_audit enable row level security;
grant select on public.driver_assistance_audit to authenticated;

create or replace function public.ober_support_can_assist_driver(p_driver_user_id uuid)
returns boolean
language sql stable security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.driver_profiles dp on dp.user_id = p_driver_user_id
    where ur.user_id = auth.uid()
      and (
        ur.role = 'super_admin'
        or (
          ur.role in ('country_admin','city_admin','support_agent')
          and ur.country_code = dp.country_code
          and (ur.city_id is null or ur.city_id = dp.city_id)
        )
      )
  );
$$;
revoke all on function public.ober_support_can_assist_driver(uuid) from public;
grant execute on function public.ober_support_can_assist_driver(uuid) to authenticated;

create policy "support agents read assigned driver documents"
  on public.driver_documents for select to authenticated
  using (public.ober_support_can_assist_driver(driver_user_id));

create policy "support agents read assigned assistance audit"
  on public.driver_assistance_audit for select to authenticated
  using (public.ober_support_can_assist_driver(driver_user_id));

create policy "support agents upload assigned private driver files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'ober-driver-private'
    and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and public.ober_support_can_assist_driver(((storage.foldername(name))[1])::uuid)
  );

create policy "support agents read assigned private driver files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'ober-driver-private'
    and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and public.ober_support_can_assist_driver(((storage.foldername(name))[1])::uuid)
  );

create or replace function public.ober_support_find_drivers(p_query text)
returns table (
  user_id uuid,
  display_name text,
  phone_e164 text,
  country_code char(2),
  city_id uuid,
  legal_name text,
  application_status text,
  onboarding_status text,
  vehicle_id uuid,
  make text,
  model text,
  model_year smallint,
  color text,
  registration_number text,
  service_code text
)
language plpgsql stable security definer
set search_path = public, auth
as $$
declare v_query text := lower(trim(coalesce(p_query,'')));
begin
  if not exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.role in ('super_admin','country_admin','city_admin','support_agent')
  ) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if length(v_query) < 2 then
    return;
  end if;
  return query
  select dp.user_id, p.display_name, coalesce(dp.phone_number,p.phone_e164),
         dp.country_code, dp.city_id, a.legal_name, a.status, dp.onboarding_status,
         v.id, v.make, v.model, v.model_year, v.color, v.registration_number, v.service_code
  from public.driver_profiles dp
  left join public.profiles p on p.id = dp.user_id
  left join lateral (
    select da.legal_name, da.status
    from public.driver_applications da
    where da.user_id = dp.user_id
    order by da.submitted_at desc limit 1
  ) a on true
  left join lateral (
    select dv.*
    from public.driver_vehicles dv
    where dv.driver_user_id = dp.user_id
    order by dv.created_at desc limit 1
  ) v on true
  where public.ober_support_can_assist_driver(dp.user_id)
    and (
      dp.user_id::text ilike '%' || v_query || '%'
      or coalesce(p.display_name,'') ilike '%' || v_query || '%'
      or coalesce(a.legal_name,'') ilike '%' || v_query || '%'
      or coalesce(dp.phone_number,p.phone_e164,'') ilike '%' || v_query || '%'
      or coalesce(v.registration_number,'') ilike '%' || v_query || '%'
    )
  order by dp.created_at desc
  limit 25;
end;
$$;
revoke all on function public.ober_support_find_drivers(text) from public;
grant execute on function public.ober_support_find_drivers(text) to authenticated;

create or replace function public.ober_support_update_driver_details(
  p_driver_user_id uuid,
  p_display_name text default null,
  p_legal_name text default null,
  p_phone_e164 text default null,
  p_vehicle_id uuid default null,
  p_vehicle_make text default null,
  p_vehicle_model text default null,
  p_vehicle_year smallint default null,
  p_vehicle_color text default null,
  p_registration_number text default null
)
returns jsonb
language plpgsql security definer
set search_path = public, auth
as $$
declare v_role text;
begin
  if not public.ober_support_can_assist_driver(p_driver_user_id) then
    raise exception 'Not authorized for this driver' using errcode = '42501';
  end if;
  if p_phone_e164 is not null and length(trim(p_phone_e164)) > 0 and p_phone_e164 !~ '^\+[1-9][0-9]{5,14}$' then
    raise exception 'Invalid phone number' using errcode = '22023';
  end if;
  update public.profiles
  set display_name = coalesce(nullif(trim(p_display_name),''),display_name),
      phone_e164 = coalesce(nullif(trim(p_phone_e164),''),phone_e164),
      updated_at = now()
  where id = p_driver_user_id;

  update public.driver_profiles
  set phone_number = coalesce(nullif(trim(p_phone_e164),''),phone_number),
      updated_at = now()
  where user_id = p_driver_user_id;

  update public.driver_applications
  set legal_name = coalesce(nullif(trim(p_legal_name),''),legal_name)
  where user_id = p_driver_user_id
    and id = (select da.id from public.driver_applications da where da.user_id=p_driver_user_id order by da.submitted_at desc limit 1);

  if p_vehicle_id is not null then
    if not exists(select 1 from public.driver_vehicles where id=p_vehicle_id and driver_user_id=p_driver_user_id) then
      raise exception 'Vehicle does not belong to this driver' using errcode = '22023';
    end if;
    update public.driver_vehicles
    set make = coalesce(nullif(trim(p_vehicle_make),''),make),
        model = coalesce(nullif(trim(p_vehicle_model),''),model),
        model_year = coalesce(p_vehicle_year,model_year),
        color = coalesce(nullif(trim(p_vehicle_color),''),color),
        registration_number = coalesce(nullif(trim(p_registration_number),''),registration_number),
        updated_at = now()
    where id = p_vehicle_id and driver_user_id = p_driver_user_id;
  elsif p_vehicle_make is not null or p_vehicle_model is not null or p_vehicle_year is not null
     or p_vehicle_color is not null or p_registration_number is not null then
    raise exception 'A vehicle must be selected before editing vehicle details' using errcode = '22023';
  end if;

  v_role := case when exists(select 1 from public.user_roles where user_id=auth.uid() and role in ('super_admin','country_admin','city_admin')) then 'admin' else 'support_agent' end;
  insert into public.driver_assistance_audit(driver_user_id,vehicle_id,actor_user_id,actor_role,action,details)
  values(p_driver_user_id,p_vehicle_id,auth.uid(),v_role,'profile_updated',
    jsonb_build_object('changed_fields', to_jsonb(array_remove(array[
      case when nullif(trim(p_display_name),'') is not null then 'display_name' end,
      case when nullif(trim(p_legal_name),'') is not null then 'legal_name' end,
      case when nullif(trim(p_phone_e164),'') is not null then 'phone_e164' end,
      case when nullif(trim(p_vehicle_make),'') is not null then 'vehicle_make' end,
      case when nullif(trim(p_vehicle_model),'') is not null then 'vehicle_model' end,
      case when p_vehicle_year is not null then 'vehicle_year' end,
      case when nullif(trim(p_vehicle_color),'') is not null then 'vehicle_color' end,
      case when nullif(trim(p_registration_number),'') is not null then 'registration_number' end
    ], null::text))));
  return jsonb_build_object('success',true);
end;
$$;
revoke all on function public.ober_support_update_driver_details(uuid,text,text,text,uuid,text,text,smallint,text,text) from public;
grant execute on function public.ober_support_update_driver_details(uuid,text,text,text,uuid,text,text,smallint,text,text) to authenticated;

create or replace function public.ober_support_assist_driver_document(
  p_driver_user_id uuid,
  p_vehicle_id uuid,
  p_document_type text,
  p_storage_path text
)
returns jsonb
language plpgsql security definer
set search_path = public, auth
as $$
declare v_document_id uuid; v_role text;
begin
  if not public.ober_support_can_assist_driver(p_driver_user_id) then
    raise exception 'Not authorized for this driver' using errcode = '42501';
  end if;
  if p_document_type not in ('identity_front','identity_back','driver_license','vehicle_registration','vehicle_insurance','vehicle_inspection','vehicle_front','vehicle_back','vehicle_side','vehicle_interior','driver_profile_photo','other') then
    raise exception 'Invalid document type' using errcode = '22023';
  end if;
  if p_storage_path is null or split_part(p_storage_path,'/',1) <> p_driver_user_id::text then
    raise exception 'Invalid storage path' using errcode = '22023';
  end if;
  if p_document_type in ('vehicle_registration','vehicle_insurance','vehicle_inspection','vehicle_front','vehicle_back','vehicle_side','vehicle_interior')
     and p_vehicle_id is null then
    raise exception 'Vehicle is required for this document' using errcode = '22023';
  end if;
  if p_vehicle_id is not null and not exists(
    select 1 from public.driver_vehicles where id=p_vehicle_id and driver_user_id=p_driver_user_id
  ) then
    raise exception 'Vehicle does not belong to this driver' using errcode = '22023';
  end if;
  if not exists(select 1 from storage.objects where bucket_id='ober-driver-private' and name=p_storage_path) then
    raise exception 'Uploaded file not found' using errcode = 'P0002';
  end if;

  insert into public.driver_documents(driver_user_id,vehicle_id,document_type,storage_path,status)
  values(p_driver_user_id,p_vehicle_id,p_document_type,p_storage_path,'pending')
  returning id into v_document_id;

  v_role := case when public.ober_is_admin() then 'admin' else 'support_agent' end;
  insert into public.driver_assistance_audit(driver_user_id,vehicle_id,document_id,actor_user_id,actor_role,action,details)
  values(p_driver_user_id,p_vehicle_id,v_document_id,auth.uid(),v_role,'document_uploaded',
    jsonb_build_object('document_type',p_document_type,'status','pending'));

  return jsonb_build_object('success',true,'document_id',v_document_id,'status','pending');
end;
$$;
revoke all on function public.ober_support_assist_driver_document(uuid,uuid,text,text) from public;
grant execute on function public.ober_support_assist_driver_document(uuid,uuid,text,text) to authenticated;
