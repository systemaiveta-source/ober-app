-- Admin-managed pricing configuration and immutable quote snapshots for partner deliveries.
-- No sample prices are inserted: an administrator must explicitly configure and activate a rule.

create table if not exists public.external_delivery_pricing_rules (
  id uuid primary key default gen_random_uuid(),
  country_code character(2) not null references public.countries(code),
  city_id uuid references public.cities(id),
  currency_code text not null references public.currencies(code),
  rule_name text not null check (char_length(btrim(rule_name)) between 2 and 120),
  base_fee_minor bigint not null check (base_fee_minor >= 0),
  included_distance_meters integer not null default 0 check (included_distance_meters >= 0),
  per_kilometer_minor bigint not null default 0 check (per_kilometer_minor >= 0),
  minimum_fee_minor bigint not null default 0 check (minimum_fee_minor >= 0),
  maximum_fee_minor bigint check (maximum_fee_minor is null or maximum_fee_minor >= minimum_fee_minor),
  driver_share_basis_points integer not null default 10000 check (driver_share_basis_points between 0 and 10000),
  enabled boolean not null default false,
  effective_from timestamptz not null default now(),
  effective_until timestamptz,
  created_by uuid references auth.users(id),
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint external_delivery_pricing_effective_window
    check (effective_until is null or effective_until > effective_from)
);

create index if not exists external_delivery_pricing_lookup_idx
  on public.external_delivery_pricing_rules(country_code, city_id, currency_code, enabled, effective_from desc);

create table if not exists public.external_delivery_pricing_audit (
  id uuid primary key default gen_random_uuid(),
  rule_id uuid not null,
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  actor_user_id uuid references auth.users(id),
  before_state jsonb,
  after_state jsonb,
  occurred_at timestamptz not null default now()
);

alter table public.external_delivery_pricing_rules enable row level security;
alter table public.external_delivery_pricing_audit enable row level security;
revoke all on public.external_delivery_pricing_rules, public.external_delivery_pricing_audit from anon, authenticated;
grant select, insert, update, delete on public.external_delivery_pricing_rules to authenticated;
grant select on public.external_delivery_pricing_audit to authenticated;
grant all on public.external_delivery_pricing_rules, public.external_delivery_pricing_audit to service_role;

drop policy if exists external_delivery_pricing_admin_read on public.external_delivery_pricing_rules;
create policy external_delivery_pricing_admin_read on public.external_delivery_pricing_rules
for select to authenticated using (
  exists (
    select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and (
        ur.role = 'super_admin'
        or (ur.role = 'country_admin' and ur.country_code = external_delivery_pricing_rules.country_code)
        or (ur.role = 'city_admin' and ur.city_id = external_delivery_pricing_rules.city_id)
      )
  )
);

drop policy if exists external_delivery_pricing_admin_insert on public.external_delivery_pricing_rules;
create policy external_delivery_pricing_admin_insert on public.external_delivery_pricing_rules
for insert to authenticated with check (
  exists (
    select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and (
        ur.role = 'super_admin'
        or (ur.role = 'country_admin' and ur.country_code = external_delivery_pricing_rules.country_code)
        or (ur.role = 'city_admin' and ur.city_id = external_delivery_pricing_rules.city_id)
      )
  )
);

drop policy if exists external_delivery_pricing_admin_update on public.external_delivery_pricing_rules;
create policy external_delivery_pricing_admin_update on public.external_delivery_pricing_rules
for update to authenticated using (
  exists (
    select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and (
        ur.role = 'super_admin'
        or (ur.role = 'country_admin' and ur.country_code = external_delivery_pricing_rules.country_code)
        or (ur.role = 'city_admin' and ur.city_id = external_delivery_pricing_rules.city_id)
      )
  )
) with check (
  exists (
    select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and (
        ur.role = 'super_admin'
        or (ur.role = 'country_admin' and ur.country_code = external_delivery_pricing_rules.country_code)
        or (ur.role = 'city_admin' and ur.city_id = external_delivery_pricing_rules.city_id)
      )
  )
);

drop policy if exists external_delivery_pricing_admin_delete on public.external_delivery_pricing_rules;
create policy external_delivery_pricing_admin_delete on public.external_delivery_pricing_rules
for delete to authenticated using (
  exists (
    select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and (
        ur.role = 'super_admin'
        or (ur.role = 'country_admin' and ur.country_code = external_delivery_pricing_rules.country_code)
        or (ur.role = 'city_admin' and ur.city_id = external_delivery_pricing_rules.city_id)
      )
  )
);

drop policy if exists external_delivery_pricing_audit_admin_read on public.external_delivery_pricing_audit;
create policy external_delivery_pricing_audit_admin_read on public.external_delivery_pricing_audit
for select to authenticated using (
  exists (
    select 1
    from public.user_roles ur
    left join public.external_delivery_pricing_rules r
      on r.id = external_delivery_pricing_audit.rule_id
    where ur.user_id = (select auth.uid())
      and (
        ur.role = 'super_admin'
        or (ur.role = 'country_admin' and r.country_code = ur.country_code)
        or (ur.role = 'city_admin' and r.city_id = ur.city_id)
      )
  )
);

create or replace function public.stamp_external_delivery_pricing_rule_actor()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.created_by := auth.uid();
    end if;
    new.updated_by := auth.uid();
  end if;
  return new;
end;
$$;

revoke all on function public.stamp_external_delivery_pricing_rule_actor() from public, anon, authenticated;

drop trigger if exists external_delivery_pricing_actor_trigger on public.external_delivery_pricing_rules;
create trigger external_delivery_pricing_actor_trigger
before insert or update on public.external_delivery_pricing_rules
for each row execute function public.stamp_external_delivery_pricing_rule_actor();

create or replace function public.audit_external_delivery_pricing_rule()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.external_delivery_pricing_audit(rule_id, action, actor_user_id, after_state)
    values (new.id, 'INSERT', auth.uid(), to_jsonb(new));
    return new;
  elsif tg_op = 'UPDATE' then
    insert into public.external_delivery_pricing_audit(rule_id, action, actor_user_id, before_state, after_state)
    values (new.id, 'UPDATE', auth.uid(), to_jsonb(old), to_jsonb(new));
    return new;
  else
    insert into public.external_delivery_pricing_audit(rule_id, action, actor_user_id, before_state)
    values (old.id, 'DELETE', auth.uid(), to_jsonb(old));
    return old;
  end if;
end;
$$;

-- Trigger-only function: prevent direct execution through the Data API.
revoke all on function public.audit_external_delivery_pricing_rule() from public, anon, authenticated;

drop trigger if exists external_delivery_pricing_audit_trigger on public.external_delivery_pricing_rules;
create trigger external_delivery_pricing_audit_trigger
after insert or update or delete on public.external_delivery_pricing_rules
for each row execute function public.audit_external_delivery_pricing_rule();

alter table public.external_delivery_orders
  add column if not exists pricing_rule_id uuid references public.external_delivery_pricing_rules(id),
  add column if not exists quoted_distance_meters integer check (quoted_distance_meters is null or quoted_distance_meters >= 0),
  add column if not exists driver_payout_minor bigint check (driver_payout_minor is null or driver_payout_minor >= 0),
  add column if not exists platform_fee_minor bigint check (platform_fee_minor is null or platform_fee_minor >= 0),
  add column if not exists pricing_snapshot jsonb,
  add column if not exists quote_created_at timestamptz,
  add column if not exists quote_expires_at timestamptz;

comment on table public.external_delivery_pricing_rules is
  'Country/city/currency scoped OBER partner delivery pricing. No implicit default tariff is applied.';
comment on column public.external_delivery_orders.pricing_snapshot is
  'Immutable copy of the accepted pricing rule and fee breakdown used for this delivery.';
