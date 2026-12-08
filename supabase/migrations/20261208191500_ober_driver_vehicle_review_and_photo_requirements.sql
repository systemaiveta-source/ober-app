alter table public.driver_documents drop constraint if exists driver_documents_document_type_check;
alter table public.driver_documents add constraint driver_documents_document_type_check
check (document_type in ('identity_front','identity_back','driver_license','vehicle_registration','vehicle_insurance','vehicle_inspection','vehicle_front','vehicle_back','vehicle_side','vehicle_interior','driver_profile_photo','driver_cover_photo','other'));
create policy "admins read driver profiles" on public.driver_profiles for select to authenticated using (public.ober_is_admin());
create policy "admins read driver vehicles" on public.driver_vehicles for select to authenticated using (public.ober_is_admin());
create policy "admins update driver vehicles" on public.driver_vehicles for update to authenticated using (public.ober_is_admin()) with check (public.ober_is_admin());
create or replace function public.ober_review_driver_vehicle(p_vehicle_id uuid, p_status text, p_active boolean default false)
returns jsonb language plpgsql security definer set search_path = public, auth
as $$
begin
  if not public.ober_is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_status not in ('approved','rejected','suspended') then raise exception 'Invalid vehicle status' using errcode = '22023'; end if;
  update public.driver_vehicles set verification_status=p_status,is_active=(p_status='approved' and p_active),updated_at=now()
  where id=p_vehicle_id;
  if not found then raise exception 'Vehicle not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('vehicle_id',p_vehicle_id,'status',p_status,'is_active',(p_status='approved' and p_active));
end;
$$;
revoke all on function public.ober_review_driver_vehicle(uuid,text,boolean) from public;
grant execute on function public.ober_review_driver_vehicle(uuid,text,boolean) to authenticated;
