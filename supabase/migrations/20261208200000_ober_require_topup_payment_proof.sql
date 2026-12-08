create or replace function public.ober_apply_wallet_topup(p_request_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, auth
as $$
declare v_request public.wallet_topup_requests%rowtype;
begin
 if not public.ober_is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
 select * into v_request from public.wallet_topup_requests where id=p_request_id for update;
 if not found then raise exception 'Top-up request not found' using errcode='P0002'; end if;
 if v_request.status<>'pending' then raise exception 'Top-up request already reviewed' using errcode='40001'; end if;
 if p_approve and v_request.proof_path is null then raise exception 'Payment proof is required before credit can be approved' using errcode='23514'; end if;
 update public.wallet_topup_requests set status=case when p_approve then 'approved' else 'rejected' end,
  admin_note=p_note,reviewed_by=auth.uid(),reviewed_at=now() where id=p_request_id;
 if p_approve then
  insert into public.driver_wallets(driver_user_id,currency_code,balance_minor)
  values(v_request.driver_user_id,v_request.currency_code,v_request.amount_minor)
  on conflict(driver_user_id) do update set balance_minor=public.driver_wallets.balance_minor+excluded.balance_minor,updated_at=now()
  where public.driver_wallets.currency_code=excluded.currency_code;
  if not found then raise exception 'Wallet currency mismatch; reconcile before approval' using errcode='22023'; end if;
  insert into public.wallet_transactions(driver_user_id,type,amount_minor,currency_code,status,reference,description)
  values(v_request.driver_user_id,'topup',v_request.amount_minor,v_request.currency_code,'posted',v_request.reference,'Recarga aprobada');
 end if;
 return jsonb_build_object('id',p_request_id,'status',case when p_approve then 'approved' else 'rejected' end);
end;
$$;
revoke all on function public.ober_apply_wallet_topup(uuid,boolean,text) from public;
grant execute on function public.ober_apply_wallet_topup(uuid,boolean,text) to authenticated;
