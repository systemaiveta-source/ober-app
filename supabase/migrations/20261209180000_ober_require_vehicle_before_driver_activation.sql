-- Enforce approved and active vehicle before an OBER driver account can be activated.
-- Wallet balance and top-up proof are intentionally not part of this decision.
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

    if not exists (
      select 1
      from public.driver_vehicles v
      where v.driver_user_id = new.user_id
        and v.verification_status = 'approved'
        and v.is_active = true
    ) then
      raise exception 'El vehículo debe estar aprobado y activo antes de activar la cuenta del chofer.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$function$;
