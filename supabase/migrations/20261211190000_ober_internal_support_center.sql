create table if not exists public.ober_support_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  user_role text not null default 'passenger' check (user_role in ('passenger','driver')),
  subject text not null default 'Consulta de soporte' check (char_length(btrim(subject)) between 3 and 160),
  status text not null default 'open' check (status in ('open','pending','resolved')),
  priority text not null default 'normal' check (priority in ('normal','high','urgent')),
  assigned_admin uuid references auth.users(id) on delete set null,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.ober_support_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ober_support_conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  sender_role text not null check (sender_role in ('passenger','driver','admin')),
  body text not null check (char_length(btrim(body)) between 1 and 5000),
  created_at timestamptz not null default now()
);
create index if not exists ober_support_conversations_user_updated_idx
  on public.ober_support_conversations(user_id, updated_at desc);
create index if not exists ober_support_conversations_status_updated_idx
  on public.ober_support_conversations(status, updated_at desc);
create index if not exists ober_support_messages_conversation_created_idx
  on public.ober_support_messages(conversation_id, created_at);
alter table public.ober_support_conversations enable row level security;
alter table public.ober_support_messages enable row level security;
grant select, insert, update on public.ober_support_conversations to authenticated;
grant select, insert on public.ober_support_messages to authenticated;
drop policy if exists ober_support_conversations_select on public.ober_support_conversations;
create policy ober_support_conversations_select on public.ober_support_conversations
for select to authenticated
using (
  user_id = (select auth.uid())
  or (select auth.jwt() ->> 'email') = 'systemaiveta@gmail.com'
  or exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role = 'super_admin')
);
drop policy if exists ober_support_conversations_insert on public.ober_support_conversations;
create policy ober_support_conversations_insert on public.ober_support_conversations
for insert to authenticated
with check (
  user_id = (select auth.uid())
  and coalesce((select auth.jwt() ->> 'email'), '') <> 'systemaiveta@gmail.com'
);
drop policy if exists ober_support_conversations_update_admin on public.ober_support_conversations;
create policy ober_support_conversations_update_admin on public.ober_support_conversations
for update to authenticated
using (
  (select auth.jwt() ->> 'email') = 'systemaiveta@gmail.com'
  or exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role = 'super_admin')
)
with check (
  (select auth.jwt() ->> 'email') = 'systemaiveta@gmail.com'
  or exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role = 'super_admin')
);
drop policy if exists ober_support_messages_select on public.ober_support_messages;
create policy ober_support_messages_select on public.ober_support_messages
for select to authenticated
using (
  exists (
    select 1 from public.ober_support_conversations c
    where c.id = conversation_id
      and (
        c.user_id = (select auth.uid())
        or (select auth.jwt() ->> 'email') = 'systemaiveta@gmail.com'
        or exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role = 'super_admin')
      )
  )
);
drop policy if exists ober_support_messages_insert on public.ober_support_messages;
create policy ober_support_messages_insert on public.ober_support_messages
for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and exists (
    select 1 from public.ober_support_conversations c
    where c.id = conversation_id
      and c.status <> 'resolved'
      and (
        (c.user_id = (select auth.uid()) and sender_role in ('passenger','driver'))
        or (
          ((select auth.jwt() ->> 'email') = 'systemaiveta@gmail.com'
            or exists (select 1 from public.user_roles ur where ur.user_id = (select auth.uid()) and ur.role = 'super_admin'))
          and sender_role = 'admin'
        )
      )
  )
);
create schema if not exists private;
create or replace function private.ober_support_touch_conversation()
returns trigger language plpgsql security definer set search_path = ''
as $
begin
  update public.ober_support_conversations
  set last_message_at = new.created_at, updated_at = now(),
      status = case when new.sender_role = 'admin' and status = 'open' then 'pending' else status end
  where id = new.conversation_id;
  return new;
end;
$;
revoke all on function private.ober_support_touch_conversation() from public, anon, authenticated;
drop trigger if exists ober_support_message_touch on public.ober_support_messages;
create trigger ober_support_message_touch
after insert on public.ober_support_messages
for each row execute function private.ober_support_touch_conversation();
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ober_support_conversations') then
    alter publication supabase_realtime add table public.ober_support_conversations;
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ober_support_messages') then
    alter publication supabase_realtime add table public.ober_support_messages;
  end if;
end $$;
