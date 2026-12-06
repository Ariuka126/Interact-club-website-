-- =====================================================================================================
-- 009_remove_members.sql: Presidents and admins can remove a person from the club (and restore them).
-- Run once in the Supabase SQL editor (any time after schema.sql). Safe to run again (idempotent).
--
--  * role 'removed': the account cannot log in and is left out of rosters, counts and divisions. Their
--    approved hours stay in hour_logs, so past totals and reports remain true.
--  * removed_prev_role / removed_at / removed_by / removed_reason: who removed them, when and why, and the
--    role to give back on Restore.
-- Permanent delete needs nothing here. Until this runs, "Remove from club" says the file is needed.
-- =====================================================================================================

begin;

-- allow the new role: drop whatever CHECK constraint limits users.role, then add the new one
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'users'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%role%'
  loop
    execute format('alter table users drop constraint %I', c.conname);
  end loop;
end $$;
alter table users add constraint users_role_check
  check (role in ('admin','pres','lead','member','volunteer','removed'));

alter table users add column if not exists removed_prev_role text;
alter table users add column if not exists removed_at        timestamptz;
alter table users add column if not exists removed_by        integer references users(id) on delete set null;
alter table users add column if not exists removed_reason    text;

commit;

-- Check it worked: should list the four removed_* columns.
select column_name from information_schema.columns where table_name = 'users' and column_name like 'removed%' order by 1;
