-- Separate driver onboarding approval from vehicle and wallet activation.
-- A driver may be approved once all required identity and vehicle documents
-- have been reviewed. Vehicle approval and a funded wallet remain separate
-- operational requirements enforced before the driver can go online.

create or replace function public.ober_validate_driver_approval()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'auth'
as $function$
declare
  v_missing integer;
begin
  if new.onboarding_status = 'approved'
     and old.onboarding_status is distinct from 'approved' then
    select count(*) into v_missing
    from (
      values
        ('identity_front'), ('identity_back'), ('driver_license'),
        ('vehicle_registration'), ('vehicle_insurance'), ('vehicle_inspection'),
        ('vehicle_front'), ('vehicle_back'), ('vehicle_side'), ('vehicle_interior'),
        ('driver_profile_photo'), ('driver_cover_photo')
    ) as required(document_type)
    where not exists (
      select 1
      from public.driver_documents d
      where d.driver_user_id = new.user_id
        and d.document_type = required.document_type
        and d.status = 'approved'
        and (d.expires_at is null or d.expires_at >= current_date)
    );

    if v_missing > 0 then
      raise exception 'Faltan documentos obligatorios aprobados (%). Revisa el expediente documental del chofer.', v_missing
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$function$;
