-- OBER: unified driver application review and request-for-more-documents workflow.
alter table public.driver_applications
  add column if not exists admin_review_note text,
  add column if not exists documents_requested_at timestamptz;

drop policy if exists "drivers read own driver applications" on public.driver_applications;
create policy "drivers read own driver applications" on public.driver_applications
  for select to authenticated using (auth.uid() = user_id);

create or replace function public.ober_admin_request_driver_documents(
  p_application_id uuid,
  p_note text
) returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_application public.driver_applications%rowtype;
  v_note text := nullif(trim(coalesce(p_note,'')), '');
begin
  if not public.ober_is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if v_note is null or length(v_note) < 5 or length(v_note) > 2000 then
    raise exception 'Indica qué documentos debe corregir o enviar (5 a 2000 caracteres).' using errcode = '22023';
  end if;

  select * into v_application
  from public.driver_applications
  where id = p_application_id
  for update;
  if not found then
    raise exception 'Driver application not found' using errcode = 'P0002';
  end if;
  if v_application.status = 'approved' then
    raise exception 'La solicitud ya está aprobada; solicita una actualización documental desde el expediente.' using errcode = '22023';
  end if;

  update public.driver_applications
    set status = 'under_review',
        admin_review_note = v_note,
        documents_requested_at = now(),
        reviewed_at = null,
        reviewed_by = null
  where id = p_application_id;

  update public.driver_profiles
    set onboarding_status = 'pending',
        availability_status = 'offline',
        moderation_reason = v_note,
        updated_at = now()
  where user_id = v_application.user_id;

  return jsonb_build_object(
    'application_id', p_application_id,
    'driver_user_id', v_application.user_id,
    'status', 'under_review',
    'admin_review_note', v_note
  );
end;
$$;
revoke all on function public.ober_admin_request_driver_documents(uuid,text) from public, anon;
grant execute on function public.ober_admin_request_driver_documents(uuid,text) to authenticated;
