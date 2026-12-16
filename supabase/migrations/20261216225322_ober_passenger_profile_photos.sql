-- Optional passenger identity details for driver request cards.
-- Profile photos are uploaded from the device to a dedicated public avatar bucket.
alter table public.profiles
  add column if not exists gender text;

alter table public.profiles
  drop constraint if exists profiles_gender_check;

alter table public.profiles
  add constraint profiles_gender_check
  check (gender is null or gender in ('male', 'female', 'unspecified'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'ober-passenger-avatars',
  'ober-passenger-avatars',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set public = true,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']::text[];

drop policy if exists "Passengers upload own profile photos" on storage.objects;
create policy "Passengers upload own profile photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'ober-passenger-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Passengers update own profile photos" on storage.objects;
create policy "Passengers update own profile photos"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'ober-passenger-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'ober-passenger-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Passengers delete own profile photos" on storage.objects;
create policy "Passengers delete own profile photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'ober-passenger-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
