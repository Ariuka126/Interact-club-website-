-- =====================================================================================================
-- 008_password_reset.sql: admin-issued temporary passwords and "change your password".
-- Run once in the Supabase SQL editor (any time after schema.sql). Safe to run again (idempotent).
--
--  * must_change_password: set when an admin issues a temporary password. While it is true the server
--    refuses every API call except the auth routes, so the member must choose a new password first.
--  * password_changed_at: when the member last chose their own password (for the audit trail).
-- Until this runs the app works as before; "Reset password" in the Admin Panel says the file is needed.
-- =====================================================================================================

begin;

alter table users add column if not exists must_change_password boolean not null default false;
alter table users add column if not exists password_changed_at timestamptz;

commit;
