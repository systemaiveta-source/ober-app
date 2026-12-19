-- Trigger-only function: prevent direct invocation through the public Data API.
revoke all on function public.ober_millas_accrue_completed_ride() from public, anon, authenticated;
