CREATE UNIQUE INDEX IF NOT EXISTS wallet_topup_crypto_txid_unique
 ON public.wallet_topup_requests(network_code,reference)
 WHERE currency_code='USDT' AND network_code IS NOT NULL AND reference IS NOT NULL;
REVOKE ALL ON FUNCTION public.ober_driver_submit_wallet_topup(uuid,bigint,text,text) FROM PUBLIC,authenticated;