-- Undoes supabase/migrations/20261207000002_admin.sql. Games already recorded by an admin stay (they are normal confirmed matches).
-- Run in the Supabase SQL editor, then: supabase migration repair --status reverted 20261207000002
drop function if exists public.admin_report_match(uuid, uuid, text, date);
alter table public.players drop column if exists is_admin;
