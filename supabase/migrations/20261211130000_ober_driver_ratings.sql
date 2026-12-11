-- Customer ratings for every completed Ober ride category.
create table if not exists public.driver_ratings (
  id uuid primary key default gen_random_uuid(),
  ride_id uuid not null unique references public.ride_requests(id) on delete cascade,
  customer_user_id uuid not null references auth.users(id) on delete cascade,
  driver_user_id uuid not null references public.driver_profiles(user_id) on delete cascade,
  service_code text not null check (service_code in ('taxi','moto_taxi','delivery','package')),
  rating smallint not null check (rating between 1 and 5),
  comment text,
  created_at timestamptz not null default now(),
  constraint driver_ratings_comment_length check (comment is null or char_length(comment) <= 500)
);

create index if not exists driver_ratings_driver_created_idx on public.driver_ratings(driver_user_id, created_at desc);
alter table public.driver_ratings enable row level security;
revoke all on public.driver_ratings from anon, authenticated;

create or replace function public.ober_get_pending_driver_rating()
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare v_result jsonb;
begin
  if auth.uid() is null then raise exception 'Debes iniciar sesión para consultar tus calificaciones.' using errcode = '42501'; end if;
  select jsonb_build_object('ride_id', r.id, 'driver_user_id', r.driver_user_id, 'service_code', r.service_code,
    'completed_at', r.completed_at, 'driver_name', coalesce(nullif(trim(p.display_name), ''), 'Conductor Ober'),
    'driver_rating', dp.rating, 'completed_trips', coalesce(dp.completed_trips, 0))
  into v_result
  from public.ride_requests r join public.driver_profiles dp on dp.user_id = r.driver_user_id
  left join public.profiles p on p.id = r.driver_user_id
  where r.customer_user_id = auth.uid() and r.status = 'completed' and r.completed_at is not null
    and r.driver_user_id is not null and not exists (select 1 from public.driver_ratings dr where dr.ride_id = r.id)
  order by r.completed_at desc limit 1;
  return v_result;
end; $$;

create or replace function public.ober_submit_driver_rating(p_ride_id uuid, p_rating integer, p_comment text default null)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare v_ride public.ride_requests%rowtype; v_comment text := nullif(trim(coalesce(p_comment, '')), ''); v_average numeric(3,2); v_count integer;
begin
  if auth.uid() is null then raise exception 'Debes iniciar sesión para calificar.' using errcode = '42501'; end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then raise exception 'Selecciona una calificación de 1 a 5 estrellas.' using errcode = '22023'; end if;
  if v_comment is not null and char_length(v_comment) > 500 then raise exception 'El comentario no puede superar 500 caracteres.' using errcode = '22023'; end if;
  select * into v_ride from public.ride_requests where id = p_ride_id for update;
  if not found or v_ride.customer_user_id <> auth.uid() then raise exception 'No se encontró un viaje que puedas calificar.' using errcode = '42501'; end if;
  if v_ride.status <> 'completed' or v_ride.completed_at is null or v_ride.driver_user_id is null then raise exception 'Solo puedes calificar un viaje completado con conductor asignado.' using errcode = '22023'; end if;
  insert into public.driver_ratings(ride_id, customer_user_id, driver_user_id, service_code, rating, comment)
  values(v_ride.id, auth.uid(), v_ride.driver_user_id, v_ride.service_code, p_rating, v_comment);
  select round(avg(rating)::numeric, 2), count(*) into v_average, v_count from public.driver_ratings where driver_user_id = v_ride.driver_user_id;
  update public.driver_profiles set rating = v_average, updated_at = now() where user_id = v_ride.driver_user_id;
  return jsonb_build_object('success', true, 'rating', p_rating, 'driver_rating', v_average, 'rating_count', v_count);
exception when unique_violation then raise exception 'Este viaje ya fue calificado.' using errcode = '23505';
end; $$;

revoke all on function public.ober_get_pending_driver_rating() from public, anon;
revoke all on function public.ober_submit_driver_rating(uuid, integer, text) from public, anon;
grant execute on function public.ober_get_pending_driver_rating() to authenticated;
grant execute on function public.ober_submit_driver_rating(uuid, integer, text) to authenticated;
