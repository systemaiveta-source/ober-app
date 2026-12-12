-- Fix local-wallet commission scale.
-- Fare amounts are stored in fare currency units (NIO has exponent 0),
-- while driver_wallets.balance_minor and wallet_transactions.amount_minor
-- use a fixed 2-decimal ledger scale. Do not use currencies.minor_unit here.
do $$
declare
  v_definition text;
begin
  v_definition := pg_get_functiondef('public.ober_debit_trip_commission()'::regprocedure);
  if position('fee_local_minor:=ceil(fee_local*power(10::numeric,coalesce(exp,2)))::bigint;' in v_definition) > 0 then
    v_definition := replace(
      v_definition,
      'fee_local_minor:=ceil(fee_local*power(10::numeric,coalesce(exp,2)))::bigint;',
      'fee_local_minor:=ceil(fee_local*100)::bigint;'
    );
    execute v_definition;
  elsif position('fee_local_minor:=ceil(fee_local*100)::bigint;' in v_definition) = 0 then
    raise exception 'Unexpected ober_debit_trip_commission definition; refusing unsafe migration.';
  end if;
end $$;
