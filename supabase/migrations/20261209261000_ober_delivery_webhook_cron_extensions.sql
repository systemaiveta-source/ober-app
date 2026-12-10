-- Enable the extensions used by the scheduled OBER webhook outbox worker.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema public;
