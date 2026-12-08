-- Bootstrap the designated OBER owner account as super administrator on signup.
-- This email was previously designated by the project owner for temporary OBER administration.
create or replace function public.bootstrap_ober_super_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if lower(coalesce(new.email, '')) = 'systemaiveta@gmail.com' then
    insert into public.user_roles (user_id, role, country_code, city_id, assigned_by)
    select new.id, 'super_admin', null, null, null
    where not exists (
      select 1 from public.user_roles
      where user_id = new.id and role = 'super_admin'
    );
  end if;
  return new;
end;
$$;

revoke all on function public.bootstrap_ober_super_admin() from public, anon, authenticated;

drop trigger if exists bootstrap_ober_super_admin_after_auth_user on auth.users;
create trigger bootstrap_ober_super_admin_after_auth_user
after insert or update of email on auth.users
for each row execute function public.bootstrap_ober_super_admin();
