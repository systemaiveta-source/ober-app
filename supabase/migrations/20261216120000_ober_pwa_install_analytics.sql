-- Track confirmed Ober PWA installations without interrupting app startup.
create table if not exists public.ober_pwa_installations (
  install_id uuid primary key,
  user_id uuid references auth.users(id) on delete set null,
  platform text not null default 'other' check (platform in ('android','ios','desktop','other')),
  install_confirmed boolean not null default false,
  first_installed_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists ober_pwa_installations_last_seen_idx
  on public.ober_pwa_installations (last_seen_at desc);
create index if not exists ober_pwa_installations_platform_idx
  on public.ober_pwa_installations (platform);

alter table public.ober_pwa_installations enable row level security;

drop policy if exists "Super admins read Ober PWA installation analytics" on public.ober_pwa_installations;
create policy "Super admins read Ober PWA installation analytics"
on public.ober_pwa_installations for select to authenticated
using (
  exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid() and ur.role = 'super_admin'
  )
);

create or replace function public.ober_record_pwa_install(
  p_install_id uuid,
  p_event text,
  p_platform text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_event not in ('appinstalled','standalone_open') then
    raise exception 'Unsupported PWA installation event';
  end if;
  if p_platform not in ('android','ios','desktop','other') then
    p_platform := 'other';
  end if;

  insert into public.ober_pwa_installations (
    install_id, user_id, platform, install_confirmed, first_installed_at, last_seen_at
  ) values (
    p_install_id, auth.uid(), p_platform, true, now(), now()
  )
  on conflict (install_id) do update set
    user_id = coalesce(public.ober_pwa_installations.user_id, excluded.user_id),
    platform = excluded.platform,
    install_confirmed = true,
    last_seen_at = now();
end;
$$;

revoke all on function public.ober_record_pwa_install(uuid,text,text) from public;
grant execute on function public.ober_record_pwa_install(uuid,text,text) to anon, authenticated;
grant select on public.ober_pwa_installations to authenticated;
