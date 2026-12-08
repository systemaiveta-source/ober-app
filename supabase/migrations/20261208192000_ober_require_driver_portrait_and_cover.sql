alter table public.driver_documents drop constraint if exists driver_documents_document_type_check;
alter table public.driver_documents add constraint driver_documents_document_type_check
check (document_type in ('identity_front','identity_back','driver_license','vehicle_registration','vehicle_insurance','vehicle_inspection','vehicle_front','vehicle_back','vehicle_side','vehicle_interior','driver_profile_photo','driver_cover_photo','other'));
create or replace function public.ober_validate_driver_approval()
returns trigger language plpgsql security definer set search_path = public, auth
as $$
declare v_missing integer;
begin
 if new.onboarding_status='approved' and old.onboarding_status is distinct from 'approved' then
  select count(*) into v_missing from (values
   ('identity_front'),('identity_back'),('driver_license'),('vehicle_registration'),('vehicle_insurance'),
   ('vehicle_inspection'),('vehicle_front'),('vehicle_back'),('vehicle_side'),('vehicle_interior'),
   ('driver_profile_photo'),('driver_cover_photo')
  ) required(document_type)
  where not exists(select 1 from public.driver_documents d where d.driver_user_id=new.user_id
   and d.document_type=required.document_type and d.status='approved'
   and (d.expires_at is null or d.expires_at>=current_date));
  if v_missing>0 then raise exception 'Driver identity, vehicle papers and all required photos must be approved' using errcode='23514'; end if;
  if not exists(select 1 from public.driver_vehicles v where v.driver_user_id=new.user_id and v.verification_status='approved' and v.is_active=true)
   then raise exception 'At least one approved active vehicle is required' using errcode='23514'; end if;
  if not exists(select 1 from public.driver_wallets w where w.driver_user_id=new.user_id and w.balance_minor>0)
   then raise exception 'Driver must have a funded OBER wallet' using errcode='23514'; end if;
 end if;
 return new;
end;
$$;
