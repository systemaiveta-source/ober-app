-- Keep assisted uploads aligned with the driver's full required document list.
-- Driver cover photos are required by the driver onboarding form and must be uploadable by authorized admin/support staff.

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
  if p_document_type not in ('identity_front','identity_back','driver_license','vehicle_registration','vehicle_insurance','vehicle_inspection','vehicle_front','vehicle_back','vehicle_side','vehicle_interior','driver_profile_photo','driver_cover_photo','other') then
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
