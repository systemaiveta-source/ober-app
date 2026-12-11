create or replace function public.ober_driver_submit_wallet_topup(
  p_payment_method_id uuid,
  p_amount_minor bigint,
  p_currency_code text,
  p_proof_path text,
  p_transaction_hash text
)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user_id uuid := auth.uid();
  v_method public.platform_payment_methods%rowtype;
  v_request_id uuid;
begin
  if v_user_id is null then
    raise exception 'Debes iniciar sesión nuevamente.';
  end if;

  select * into v_method
  from public.platform_payment_methods
  where id = p_payment_method_id and is_active = true;

  if not found then
    raise exception 'El método de pago ya no está disponible.';
  end if;

  if v_method.payment_type = 'crypto' then
    if p_transaction_hash is null or length(btrim(p_transaction_hash)) < 8
       or length(btrim(p_transaction_hash)) > 200 then
      raise exception 'Debes indicar un hash de transacción válido para el pago con criptomonedas.';
    end if;
  elsif nullif(btrim(coalesce(p_transaction_hash, '')), '') is not null then
    raise exception 'No se debe enviar hash para este método de pago.';
  end if;

  v_request_id := public.ober_driver_submit_wallet_topup(
    p_payment_method_id, p_amount_minor, p_currency_code, p_proof_path
  );

  if v_method.payment_type = 'crypto' then
    update public.wallet_topup_requests
    set reference = btrim(p_transaction_hash)
    where id = v_request_id and driver_user_id = v_user_id;

    if not found then
      raise exception 'No se pudo guardar el hash de transacción.';
    end if;
  end if;

  return v_request_id;
end;
$$;

revoke all on function public.ober_driver_submit_wallet_topup(uuid,bigint,text,text,text) from public;
grant execute on function public.ober_driver_submit_wallet_topup(uuid,bigint,text,text,text) to authenticated;
