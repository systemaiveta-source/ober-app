-- Keep passenger profile photos private. Only the profile owner can list/read via Storage;
-- the trusted driver dashboard function issues short-lived signed URLs to drivers with an active offer.
update storage.buckets
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']::text[]
where id = 'ober-passenger-avatars';

drop policy if exists "Passengers read own profile photos" on storage.objects;
create policy "Passengers read own profile photos"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'ober-passenger-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );