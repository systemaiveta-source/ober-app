-- Admin review access and role-scoped payment/commission configuration.
create policy "admins review driver documents" on public.driver_documents for select to authenticated using (public.ober_is_admin());
create policy "admins review wallet topups" on public.wallet_topup_requests for select to authenticated using (public.ober_is_admin());
create policy "admins manage platform payment methods" on public.platform_payment_methods for all to authenticated using (public.ober_is_admin()) with check (public.ober_is_admin());
create policy "admins manage platform commissions" on public.platform_commissions for all to authenticated using (public.ober_is_admin()) with check (public.ober_is_admin());

create or replace function public.ober_admin_upsert_commission(
  p_country_code char(2), p_service_code text, p_commission_bps integer, p_minimum_commission_minor bigint default 0
) returns jsonb language plpgsql security definer set search_path = public, auth
as $$
declare v_row public.platform_commissions%rowtype;
begin
  if not public.ober_is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_commission_bps < 0 or p_commission_bps > 5000 or p_minimum_commission_minor < 0 then
    raise exception 'Invalid commission values' using errcode = '22023';
  end if;
  insert into public.platform_commissions(country_code,service_code,commission_bps,minimum_commission_minor,updated_by,updated_at)
  values(p_country_code,p_service_code,p_commission_bps,p_minimum_commission_minor,auth.uid(),now())
  on conflict(country_code,service_code) do update set commission_bps=excluded.commission_bps,
    minimum_commission_minor=excluded.minimum_commission_minor,updated_by=auth.uid(),updated_at=now()
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.ober_admin_upsert_commission(char(2),text,integer,bigint) from public;
grant execute on function public.ober_admin_upsert_commission(char(2),text,integer,bigint) to authenticated;

-- Drivers cannot self-approve vehicles or make an unverified vehicle active.
create or replace function public.ober_guard_driver_vehicle_verification()
returns trigger language plpgsql set search_path = public, auth
as $$
begin
  if auth.uid() = old.driver_user_id then
    if new.verification_status is distinct from old.verification_status
       or new.is_active is distinct from old.is_active then
      raise exception 'Vehicle verification is controlled by OBER administration' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists ober_guard_driver_vehicle_verification on public.driver_vehicles;
create trigger ober_guard_driver_vehicle_verification before update on public.driver_vehicles
for each row execute function public.ober_guard_driver_vehicle_verification();

-- Required driver/vehicle compliance must be complete before a driver profile is approved.
create or replace function public.ober_validate_driver_approval()
returns trigger language plpgsql security definer set search_path = public, auth
as $$
declare v_missing integer;
begin
  if new.onboarding_status = 'approved' and old.onboarding_status is distinct from 'approved' then
    select count(*) into v_missing
    from (values
      ('identity_front'),('identity_back'),('driver_license'),
      ('vehicle_registration'),('vehicle_insurance'),('vehicle_inspection'),
      ('vehicle_front'),('vehicle_back'),('vehicle_side'),('vehicle_interior')
    ) required(document_type)
    where not exists (
      select 1 from public.driver_documents d
      where d.driver_user_id=new.user_id and d.document_type=required.document_type
        and d.status='approved' and (d.expires_at is null or d.expires_at >= current_date)
    );
    if v_missing > 0 then raise exception 'Driver documents are incomplete or not approved' using errcode = '23514'; end if;
    if not exists(select 1 from public.driver_vehicles v where v.driver_user_id=new.user_id and v.verification_status='approved' and v.is_active=true) then
      raise exception 'At least one approved active vehicle is required' using errcode = '23514';
    end if;
    if not exists(select 1 from public.driver_wallets w where w.driver_user_id=new.user_id and w.balance_minor > 0) then
      raise exception 'Driver must have a funded OBER wallet' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists ober_validate_driver_approval on public.driver_profiles;
create trigger ober_validate_driver_approval before update of onboarding_status on public.driver_profiles
for each row execute function public.ober_validate_driver_approval();
