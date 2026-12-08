-- Prevent duplicate in-review driver applications while allowing a new application after a decision.
create unique index driver_applications_one_open_per_user
on public.driver_applications(user_id)
where status in ('pending','under_review');
