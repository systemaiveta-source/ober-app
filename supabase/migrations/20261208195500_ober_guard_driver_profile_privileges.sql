create or replace function public.ober_guard_driver_profile_privileges()
returns trigger language plpgsql set search_path = public, auth
as $$
begin
 if auth.uid() = new.user_id then
  if tg_op='INSERT' and (new.onboarding_status<>'pending' or new.availability_status<>'offline' or new.rating<>5.00 or new.completed_trips<>0) then
   raise exception 'Driver approval and performance fields are controlled by OBER' using errcode='42501';
  end if;
  if tg_op='UPDATE' and (
    new.onboarding_status is distinct from old.onboarding_status
    or new.rating is distinct from old.rating
    or new.completed_trips is distinct from old.completed_trips
    or new.suspended_at is distinct from old.suspended_at
    or new.suspended_by is distinct from old.suspended_by
    or new.moderation_reason is distinct from old.moderation_reason
  ) then
   raise exception 'Driver approval and moderation are controlled by OBER administration' using errcode='42501';
  end if;
 end if;
 return new;
end;
$$;
drop trigger if exists ober_guard_driver_profile_privileges on public.driver_profiles;
create trigger ober_guard_driver_profile_privileges before insert or update on public.driver_profiles
for each row execute function public.ober_guard_driver_profile_privileges();
revoke all on function public.ober_guard_driver_profile_privileges() from public, anon, authenticated;
