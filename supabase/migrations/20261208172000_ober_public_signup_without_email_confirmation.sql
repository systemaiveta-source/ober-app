create table if not exists public.registration_rate_limits (
  ip_hash text primary key,
  window_started_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0)
);

alter table public.registration_rate_limits enable row level security;
revoke all on table public.registration_rate_limits from public, anon, authenticated;
grant all on table public.registration_rate_limits to service_role;

create or replace function public.consume_registration_attempt(p_ip_hash text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attempts integer;
begin
  if p_ip_hash is null or length(p_ip_hash) < 32 then
    return false;
  end if;

  insert into public.registration_rate_limits (ip_hash, window_started_at, attempts)
  values (p_ip_hash, now(), 1)
  on conflict (ip_hash) do update
    set attempts = case
      when public.registration_rate_limits.window_started_at < now() - interval '1 hour' then 1
      else public.registration_rate_limits.attempts + 1
    end,
    window_started_at = case
      when public.registration_rate_limits.window_started_at < now() - interval '1 hour' then now()
      else public.registration_rate_limits.window_started_at
    end
  returning attempts into v_attempts;

  return v_attempts <= 5;
end;
$$;

revoke all on function public.consume_registration_attempt(text) from public, anon, authenticated;
grant execute on function public.consume_registration_attempt(text) to service_role;
