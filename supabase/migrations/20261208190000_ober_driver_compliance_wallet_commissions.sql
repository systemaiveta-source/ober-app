-- OBER driver compliance, prepaid commission wallet and payment preferences.
alter table public.profiles
  add column if not exists cover_image_path text;

alter table public.driver_profiles
  add column if not exists moderation_reason text,
  add column if not exists suspended_at timestamptz,
  add column if not exists suspended_by uuid references auth.users(id);

create table if not exists public.driver_documents (
  id uuid primary key default gen_random_uuid(),
  driver_user_id uuid not null references public.driver_profiles(user_id) on delete cascade,
  vehicle_id uuid references public.driver_vehicles(id) on delete cascade,
  document_type text not null check (document_type in ('identity_front','identity_back','driver_license','vehicle_registration','vehicle_insurance','vehicle_inspection','vehicle_front','vehicle_back','vehicle_side','vehicle_interior','driver_profile_photo','other')),
  storage_path text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  rejection_reason text,
  expires_at date,
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists driver_documents_driver_idx on public.driver_documents(driver_user_id, status);
alter table public.driver_documents enable row level security;
grant select, insert, update on public.driver_documents to authenticated;
create policy "drivers read own documents" on public.driver_documents for select to authenticated using (auth.uid() = driver_user_id);
create policy "drivers submit own documents" on public.driver_documents for insert to authenticated with check (auth.uid() = driver_user_id and status = 'pending' and reviewed_by is null);
create policy "drivers replace own pending documents" on public.driver_documents for update to authenticated using (auth.uid() = driver_user_id and status <> 'approved') with check (auth.uid() = driver_user_id and status = 'pending' and reviewed_by is null);

create table if not exists public.driver_wallets (
  driver_user_id uuid primary key references public.driver_profiles(user_id) on delete cascade,
  currency_code text not null references public.currencies(code),
  balance_minor bigint not null default 0 check (balance_minor >= 0),
  updated_at timestamptz not null default now()
);
alter table public.driver_wallets enable row level security;
grant select on public.driver_wallets to authenticated;
create policy "drivers read own wallet" on public.driver_wallets for select to authenticated using (auth.uid() = driver_user_id);

create table if not exists public.wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  driver_user_id uuid not null references public.driver_profiles(user_id),
  ride_id uuid references public.ride_requests(id),
  type text not null check (type in ('topup','commission','adjustment','refund')),
  amount_minor bigint not null check (amount_minor > 0),
  currency_code text not null references public.currencies(code),
  status text not null default 'posted' check (status in ('pending','posted','rejected')),
  reference text,
  description text,
  created_at timestamptz not null default now(),
  unique (ride_id, type)
);
create index if not exists wallet_transactions_driver_idx on public.wallet_transactions(driver_user_id, created_at desc);
alter table public.wallet_transactions enable row level security;
grant select on public.wallet_transactions to authenticated;
create policy "drivers read own wallet ledger" on public.wallet_transactions for select to authenticated using (auth.uid() = driver_user_id);

create table if not exists public.platform_commissions (
  id uuid primary key default gen_random_uuid(),
  country_code char(2) not null references public.countries(code),
  service_code text not null references public.service_types(code),
  commission_bps integer not null default 1500 check (commission_bps between 0 and 5000),
  minimum_commission_minor bigint not null default 0 check (minimum_commission_minor >= 0),
  is_active boolean not null default true,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  unique(country_code, service_code)
);
alter table public.platform_commissions enable row level security;
grant select on public.platform_commissions to authenticated;
create policy "drivers and customers read active commission config" on public.platform_commissions for select to authenticated using (is_active);

create table if not exists public.platform_payment_methods (
  id uuid primary key default gen_random_uuid(),
  country_code char(2) not null references public.countries(code),
  name text not null,
  instructions text not null,
  account_name text,
  account_number text,
  payment_type text not null default 'bank' check (payment_type in ('bank','mobile_wallet','cash_agent','crypto','other')),
  currency_code text not null references public.currencies(code),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.platform_payment_methods enable row level security;
grant select on public.platform_payment_methods to authenticated;
create policy "authenticated read active platform payment methods" on public.platform_payment_methods for select to authenticated using (is_active);

create table if not exists public.wallet_topup_requests (
  id uuid primary key default gen_random_uuid(),
  driver_user_id uuid not null references public.driver_profiles(user_id),
  payment_method_id uuid not null references public.platform_payment_methods(id),
  amount_minor bigint not null check (amount_minor > 0),
  currency_code text not null references public.currencies(code),
  proof_path text,
  reference text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  admin_note text,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.wallet_topup_requests enable row level security;
grant select, insert on public.wallet_topup_requests to authenticated;
create policy "drivers read own topups" on public.wallet_topup_requests for select to authenticated using (auth.uid() = driver_user_id);
create policy "drivers request own topups" on public.wallet_topup_requests for insert to authenticated with check (auth.uid() = driver_user_id and status = 'pending' and reviewed_by is null);

create table if not exists public.driver_payment_methods (
  id uuid primary key default gen_random_uuid(),
  driver_user_id uuid not null references public.driver_profiles(user_id) on delete cascade,
  name text not null,
  payment_type text not null default 'other' check (payment_type in ('bank','mobile_wallet','cash','crypto','other')),
  account_name text,
  account_number text,
  instructions text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.driver_payment_methods enable row level security;
grant select, insert, update, delete on public.driver_payment_methods to authenticated;
create policy "drivers manage own payout methods" on public.driver_payment_methods for all to authenticated using (auth.uid() = driver_user_id) with check (auth.uid() = driver_user_id);

create or replace function public.ober_is_admin()
returns boolean language sql stable security definer set search_path = public, auth
as $$
  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.role in ('super_admin','country_admin','city_admin','finance_admin')
  );
$$;
revoke all on function public.ober_is_admin() from public;
grant execute on function public.ober_is_admin() to authenticated;

create or replace function public.ober_apply_wallet_topup(p_request_id uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, auth
as $$
declare
  v_request public.wallet_topup_requests%rowtype;
begin
  if not public.ober_is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into v_request from public.wallet_topup_requests where id = p_request_id for update;
  if not found then raise exception 'Top-up request not found' using errcode = 'P0002'; end if;
  if v_request.status <> 'pending' then raise exception 'Top-up request already reviewed' using errcode = '40001'; end if;
  update public.wallet_topup_requests set
    status = case when p_approve then 'approved' else 'rejected' end,
    admin_note = p_note, reviewed_by = auth.uid(), reviewed_at = now()
  where id = p_request_id;
  if p_approve then
    insert into public.driver_wallets(driver_user_id,currency_code,balance_minor)
    values(v_request.driver_user_id,v_request.currency_code,v_request.amount_minor)
    on conflict(driver_user_id) do update
      set balance_minor = public.driver_wallets.balance_minor + excluded.balance_minor,
          updated_at = now()
      where public.driver_wallets.currency_code = excluded.currency_code;
    if not found then raise exception 'Wallet currency mismatch; reconcile before approval' using errcode = '22023'; end if;
    insert into public.wallet_transactions(driver_user_id,type,amount_minor,currency_code,status,reference,description)
    values(v_request.driver_user_id,'topup',v_request.amount_minor,v_request.currency_code,'posted',v_request.reference,'Recarga aprobada');
  end if;
  return jsonb_build_object('id',p_request_id,'status',case when p_approve then 'approved' else 'rejected' end);
end;
$$;
revoke all on function public.ober_apply_wallet_topup(uuid,boolean,text) from public;
grant execute on function public.ober_apply_wallet_topup(uuid,boolean,text) to authenticated;

create or replace function public.ober_debit_trip_commission()
returns trigger language plpgsql security definer set search_path = public, auth
as $$
declare
  v_rate public.platform_commissions%rowtype;
  v_balance public.driver_wallets%rowtype;
  v_base bigint;
  v_fee bigint;
begin
  if new.status = 'completed' and old.status <> 'completed' and new.driver_user_id is not null then
    select * into v_rate from public.platform_commissions
      where country_code = new.country_code and service_code = new.service_code and is_active = true;
    if not found then raise exception 'Platform commission is not configured for this market' using errcode = '22023'; end if;
    v_base := coalesce(new.final_fare_minor,new.estimated_fare_minor,0);
    v_fee := greatest(v_rate.minimum_commission_minor, (v_base * v_rate.commission_bps + 9999) / 10000);
    select * into v_balance from public.driver_wallets where driver_user_id = new.driver_user_id for update;
    if not found or v_balance.balance_minor < v_fee then
      raise exception 'Insufficient OBER wallet balance. Recharge to continue.' using errcode = '23514';
    end if;
    update public.driver_wallets set balance_minor = balance_minor - v_fee, updated_at = now()
      where driver_user_id = new.driver_user_id;
    insert into public.wallet_transactions(driver_user_id,ride_id,type,amount_minor,currency_code,status,description)
      values(new.driver_user_id,new.id,'commission',v_fee,v_balance.currency_code,'posted','Comisión OBER por viaje completado');
  end if;
  return new;
end;
$$;
drop trigger if exists ober_debit_trip_commission on public.ride_requests;
create trigger ober_debit_trip_commission before update of status on public.ride_requests
for each row execute function public.ober_debit_trip_commission();

create or replace function public.ober_check_driver_wallet_before_accept()
returns trigger language plpgsql security definer set search_path = public, auth
as $$
declare
  v_rate public.platform_commissions%rowtype;
  v_balance public.driver_wallets%rowtype;
  v_required bigint;
begin
  if new.status = 'accepted' and old.status <> 'accepted' and new.driver_user_id is not null then
    select * into v_rate from public.platform_commissions
      where country_code = new.country_code and service_code = new.service_code and is_active = true;
    if not found then raise exception 'Platform commission is not configured for this market' using errcode = '22023'; end if;
    v_required := greatest(v_rate.minimum_commission_minor,
      (coalesce(new.estimated_fare_minor,0) * v_rate.commission_bps + 9999) / 10000);
    select * into v_balance from public.driver_wallets where driver_user_id = new.driver_user_id for update;
    if not found or v_balance.balance_minor < v_required then
      raise exception 'Insufficient OBER wallet balance. Recharge to receive trips.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists ober_check_driver_wallet_before_accept on public.ride_requests;
create trigger ober_check_driver_wallet_before_accept before update of status on public.ride_requests
for each row execute function public.ober_check_driver_wallet_before_accept();

create or replace function public.ober_admin_set_driver_status(p_driver_user_id uuid, p_status text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public, auth
as $$
begin
  if not public.ober_is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_status not in ('pending','approved','rejected','suspended') then raise exception 'Invalid driver status' using errcode = '22023'; end if;
  update public.driver_profiles set onboarding_status = p_status,
    availability_status = case when p_status = 'suspended' then 'paused' else availability_status end,
    moderation_reason = p_reason,
    suspended_at = case when p_status = 'suspended' then now() else null end,
    suspended_by = case when p_status = 'suspended' then auth.uid() else null end,
    updated_at = now()
  where user_id = p_driver_user_id;
  if not found then raise exception 'Driver not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('driver_user_id',p_driver_user_id,'status',p_status);
end;
$$;
revoke all on function public.ober_admin_set_driver_status(uuid,text,text) from public;
grant execute on function public.ober_admin_set_driver_status(uuid,text,text) to authenticated;

create or replace function public.ober_review_driver_document(p_document_id uuid, p_status text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public, auth
as $$
begin
  if not public.ober_is_admin() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_status not in ('approved','rejected') then raise exception 'Invalid review status' using errcode = '22023'; end if;
  update public.driver_documents set status=p_status,rejection_reason=p_reason,reviewed_at=now(),reviewed_by=auth.uid(),updated_at=now()
  where id=p_document_id;
  if not found then raise exception 'Document not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('document_id',p_document_id,'status',p_status);
end;
$$;
revoke all on function public.ober_review_driver_document(uuid,text,text) from public;
grant execute on function public.ober_review_driver_document(uuid,text,text) to authenticated;

-- Private bucket: document paths are not publicly readable.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('ober-driver-private','ober-driver-private',false,12582912,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict(id) do nothing;
create policy "drivers upload private driver files" on storage.objects for insert to authenticated
with check (bucket_id='ober-driver-private' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "drivers read own private driver files" on storage.objects for select to authenticated
using (bucket_id='ober-driver-private' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "admins read private driver files" on storage.objects for select to authenticated
using (bucket_id='ober-driver-private' and public.ober_is_admin());

