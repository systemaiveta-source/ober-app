insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ober-email-assets', 'ober-email-assets', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Super admins upload Ober email assets" on storage.objects;
create policy "Super admins upload Ober email assets"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'ober-email-assets'
  and exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid() and ur.role = 'super_admin'
  )
);
