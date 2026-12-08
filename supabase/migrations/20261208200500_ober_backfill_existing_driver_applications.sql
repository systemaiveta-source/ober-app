insert into public.driver_profiles(user_id,country_code,city_id,onboarding_status,availability_status)
select user_id,country_code,city_id,'pending','offline'
from public.driver_applications
where status in ('pending','under_review','approved')
on conflict(user_id) do nothing;