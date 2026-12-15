-- Store the driver's contact phone on the driver profile without changing existing registration records.
alter table public.driver_profiles
  add column if not exists phone_number text;

comment on column public.driver_profiles.phone_number is
  'Driver contact phone number supplied during driver registration, including country code.';
