drop policy if exists "admins read all user roles for backoffice" on public.user_roles;
drop policy if exists "users read own roles" on public.user_roles;
create policy "users and admins read user roles"
on public.user_roles for select to authenticated
using ((select auth.uid()) = user_id or public.ober_is_admin());
