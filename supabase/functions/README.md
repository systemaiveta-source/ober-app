# OBER Edge Functions

Deploy functions from this folder to the dedicated Supabase project `xttnnyykvhbajfkqjuxx`.

## Push notifications

Function: `send-push`

Configure these Supabase Edge Function secrets before sending notifications:

- `SUPABASE_URL` — project URL
- `SUPABASE_ANON_KEY` or `SUPABASE_PUBLISHABLE_KEY` — public API key
- `SUPABASE_SERVICE_ROLE_KEY` — server-only secret; never expose it to the browser
- `VAPID_PUBLIC_KEY` — Web Push public key (also set as frontend `VITE_VAPID_PUBLIC_KEY`)
- `VAPID_PRIVATE_KEY` — Web Push private key (server only)
- `VAPID_SUBJECT` — e.g. `mailto:admin@your-domain.example`

Do not commit any private keys. Generate a VAPID key pair with a trusted Web Push key generator or `web-push generate-vapid-keys`, then store private values in Supabase Edge Function secrets and the public value in the hosting environment.

The function verifies the caller's access token and only allows service participants to notify the other participant. It removes expired subscriptions.
