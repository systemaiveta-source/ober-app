-- Keep permanent email delivery failures out of every Ober email channel.
create table if not exists public.ober_email_suppressions (
  email text primary key,
  reason text not null default 'permanent_bounce',
  source text not null default 'delivery_status_notification',
  diagnostic text,
  created_at timestamptz not null default now(),
  constraint ober_email_suppressions_email_normalized check (email = lower(btrim(email)))
);
alter table public.ober_email_suppressions enable row level security;
revoke all on table public.ober_email_suppressions from anon, authenticated;
grant all on table public.ober_email_suppressions to service_role;
comment on table public.ober_email_suppressions is 'Server-only suppression list for addresses with confirmed permanent delivery failures. Does not alter user accounts.';
insert into public.ober_email_suppressions (email, reason, source, diagnostic) values
('sysemaiveta@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('marjorieherrera@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('alfa@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('gl973778@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('rhansell160@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('dgvrto@gomail.com','permanent_bounce','gmail_dsn','5.4.3 recipient domain does not exist'),
('juniorbsqes@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('ebelingflpz@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('joandercjina@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('edwinmrdag@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('angela@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('srasaguleragutierre@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('gorgeaga@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('agurre@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('yujeylinrys@gomail.com','permanent_bounce','gmail_dsn','5.4.3 recipient domain does not exist'),
('lopez@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('diego@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('martin@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('adelaepna@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('dgvtfernandes@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('ytorrelpz@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('fargafbl@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('noeltlles@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('reinajiron@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('a85410260@gmil.con','permanent_bounce','gmail_dsn','5.1.2 recipient domain does not exist'),
('joelperezroble3@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist'),
('69merlensanchezpelgrin@gamil.com','permanent_bounce','gmail_dsn','511 permanent recipient rejection'),
('alex@gmail.com','permanent_bounce','gmail_dsn','550 5.1.1 mailbox does not exist')
on conflict (email) do update set reason=excluded.reason, source=excluded.source, diagnostic=excluded.diagnostic;