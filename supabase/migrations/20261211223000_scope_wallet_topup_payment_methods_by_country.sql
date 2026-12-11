ALTER TABLE public.platform_payment_methods
  DROP CONSTRAINT IF EXISTS platform_payment_methods_payment_type_check;
ALTER TABLE public.platform_payment_methods
  ADD CONSTRAINT platform_payment_methods_payment_type_check
  CHECK (payment_type = ANY (ARRAY['bank','mobile_wallet','cash_agent','crypto','digital_payment','other']));

ALTER TABLE public.wallet_topup_requests
  ADD COLUMN IF NOT EXISTS country_code character(2);

UPDATE public.wallet_topup_requests t
SET country_code = pm.country_code
FROM public.platform_payment_methods pm
WHERE t.payment_method_id = pm.id
  AND t.country_code IS NULL;

ALTER TABLE public.wallet_topup_requests
  DROP CONSTRAINT IF EXISTS wallet_topup_requests_country_code_fkey;
ALTER TABLE public.wallet_topup_requests
  ADD CONSTRAINT wallet_topup_requests_country_code_fkey
  FOREIGN KEY (country_code) REFERENCES public.countries(code);

CREATE INDEX IF NOT EXISTS wallet_topup_requests_country_created_idx
  ON public.wallet_topup_requests(country_code, created_at DESC);

CREATE OR REPLACE FUNCTION public.ober_driver_submit_wallet_topup(
  p_payment_method_id uuid,
  p_amount_minor bigint,
  p_currency_code text,
  p_proof_path text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public','auth','storage'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_request_id uuid;
  v_method public.platform_payment_methods%rowtype;
  v_driver_country character(2);
  v_country_currency text;
  v_missing integer;
begin
  if v_user_id is null then
    raise exception 'Debes iniciar sesión nuevamente.';
  end if;

  select dp.country_code into v_driver_country
  from public.driver_profiles dp
  where dp.user_id = v_user_id
    and dp.onboarding_status = 'approved';

  if not found or v_driver_country is null then
    raise exception 'Tu perfil de conductor todavía no ha sido aprobado por OBER.' using errcode='23514';
  end if;

  select c.default_currency_code into v_country_currency
  from public.countries c
  where c.code = v_driver_country and c.is_enabled = true;

  if not found or upper(v_country_currency) <> upper(coalesce(p_currency_code,'')) then
    raise exception 'La moneda de la recarga no corresponde al país registrado del conductor.' using errcode='22023';
  end if;

  select count(*) into v_missing
  from (values
    ('identity_front'),('identity_back'),('driver_license'),
    ('vehicle_registration'),('vehicle_insurance'),('vehicle_inspection'),
    ('vehicle_front'),('vehicle_back'),('vehicle_side'),('vehicle_interior'),
    ('driver_profile_photo'),('driver_cover_photo')
  ) as required(document_type)
  where not exists (
    select 1 from (
      select d.status,d.expires_at
      from public.driver_documents d
      where d.driver_user_id=v_user_id and d.document_type=required.document_type
      order by d.created_at desc,d.id desc limit 1
    ) latest
    where latest.status='approved'
      and (latest.expires_at is null or latest.expires_at>=current_date)
  );

  if v_missing>0 then
    raise exception 'Tu expediente todavía tiene % documentos obligatorios pendientes, rechazados o vencidos.',v_missing using errcode='23514';
  end if;

  if not exists (
    select 1 from public.driver_vehicles v
    where v.driver_user_id=v_user_id and v.verification_status='approved' and v.is_active=true
  ) then
    raise exception 'Tu vehículo todavía no ha sido aprobado y activado por OBER.' using errcode='23514';
  end if;

  if p_proof_path is null or btrim(p_proof_path)='' or split_part(p_proof_path,'/',1)<>v_user_id::text then
    raise exception 'El comprobante no pertenece a tu cuenta. Vuelve a adjuntarlo.';
  end if;
  if p_amount_minor is null or p_amount_minor<100 then
    raise exception 'La recarga mínima es 1 unidad monetaria.';
  end if;
  if p_currency_code is null or length(btrim(p_currency_code))<>3 then
    raise exception 'La moneda de recarga no es válida.';
  end if;

  select * into v_method
  from public.platform_payment_methods
  where id=p_payment_method_id
    and is_active=true
    and country_code=v_driver_country
    and upper(currency_code)=upper(v_country_currency);

  if not found then
    raise exception 'No hay un método de pago activo para tu país y moneda. Contacta con administración.';
  end if;

  if not exists (
    select 1 from storage.objects
    where bucket_id='ober-driver-private' and name=p_proof_path
  ) then
    raise exception 'No encontramos el comprobante cargado. Adjunta el archivo nuevamente.';
  end if;

  insert into public.wallet_topup_requests(
    driver_user_id,payment_method_id,country_code,amount_minor,currency_code,proof_path,status
  )
  values(
    v_user_id,p_payment_method_id,v_driver_country,p_amount_minor,
    upper(btrim(p_currency_code)),p_proof_path,'pending'
  )
  returning id into v_request_id;

  return v_request_id;
end;
$function$;

REVOKE ALL ON FUNCTION public.ober_driver_submit_wallet_topup(uuid,bigint,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ober_driver_submit_wallet_topup(uuid,bigint,text,text) TO authenticated;
