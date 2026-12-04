-- =====================================================================================================
-- 007_club_v2.sql: divisions + chat, QR friends, event join QR, volunteer task check-in, academic terms.
-- Run once in the Supabase SQL editor AFTER 006_hour_grants.sql. Safe to run again (idempotent).
--
-- Design notes
--  * Divisions ARE the existing four sectors (same keys: Creative, Events, Finance, Community), so every
--    existing event, Sector Head and leaderboard keeps working. Creative is shown as "Art & Design".
--  * Event participants stay in the existing `signups` table (one row per member per event); this
--    migration only records HOW they joined (app or QR). No second participant table.
--  * Volunteer task check-ins write their hours into the existing `hour_logs` (task_id set), so totals,
--    approvals, certificates and the Rotary CSV keep one source of truth. `task_checkins` is the
--    anti-cheat record of each scan (method, token window, offline flag) pointing at that hour_log.
--  * Security: the app logs in with its own Express sessions and talks to Postgres with the service key.
--    RLS is ENABLED with NO policies on every new table, which denies the public anon/authenticated
--    roles completely; only the server (service key) can read or write. Do not add "allow all" policies.
-- =====================================================================================================

begin;

-- ---------- academic terms: one current term; past terms are read-only archives -------------------------
create table if not exists academic_terms (
  id          serial primary key,
  label       text not null unique check (length(label) between 4 and 40),   -- e.g. '2026–2027'
  starts_on   date not null,
  ends_on     date not null check (ends_on > starts_on),
  is_current  boolean not null default false,
  archived    boolean not null default false,                                 -- archived = read-only
  created_at  timestamptz not null default now()
);
create unique index if not exists one_current_term on academic_terms (is_current) where is_current;
insert into academic_terms (label, starts_on, ends_on, is_current)
  values ('2026–2027', '2026-09-01', '2027-08-31', true)
  on conflict (label) do nothing;

-- current term id, used as the default for new rows
create or replace function current_term_id() returns integer language sql stable as
  $$ select id from academic_terms where is_current limit 1 $$;

-- ---------- divisions (= sectors) -----------------------------------------------------------------------
create table if not exists divisions (
  key      text primary key check (key in ('Creative','Events','Finance','Community')),
  name     text not null,
  name_mn  text not null,
  blurb    text not null default '',
  sort     integer not null default 0
);
insert into divisions (key, name, name_mn, sort) values
  ('Creative',  'Art & Design',            'Урлаг, дизайн',                  1),
  ('Events',    'Events & Operations',     'Арга хэмжээ, зохион байгуулалт', 2),
  ('Finance',   'Finance & Marketing',     'Санхүү, маркетинг',              3),
  ('Community', 'Community & Partnership', 'Олон нийт, түншлэл',             4)
on conflict (key) do update set name = excluded.name, name_mn = excluded.name_mn, sort = excluded.sort;

create table if not exists division_members (
  id            serial primary key,
  division_key  text not null references divisions(key),
  user_id       integer not null references users(id) on delete cascade,
  term_id       integer not null references academic_terms(id) default current_term_id(),
  role          text not null default 'member' check (role in ('lead','member')),
  joined_at     timestamptz not null default now(),
  unique (division_key, user_id, term_id)
);
create index if not exists idx_division_members_user on division_members(user_id, term_id);
-- backfill: everyone with a sector belongs to it this term; Sector Heads are its leads
insert into division_members (division_key, user_id, term_id, role)
  select u.sector, u.id, current_term_id(), case when u.role = 'lead' then 'lead' else 'member' end
  from users u where u.sector is not null and u.role in ('lead','member','pres')
on conflict (division_key, user_id, term_id) do nothing;

create table if not exists division_messages (
  id            bigserial primary key,
  division_key  text not null references divisions(key),
  user_id       integer references users(id) on delete set null,
  body          text not null check (length(body) between 1 and 1000),
  pinned        boolean not null default false,
  deleted_at    timestamptz,                                  -- soft delete by a lead/President (kept for audit)
  deleted_by    integer references users(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists idx_division_messages_feed on division_messages(division_key, id desc);
create index if not exists idx_division_messages_pinned on division_messages(division_key) where pinned and deleted_at is null;

-- unread badges: the last message each member has seen in each division
create table if not exists division_reads (
  user_id       integer not null references users(id) on delete cascade,
  division_key  text not null references divisions(key),
  last_read_id  bigint not null default 0,
  primary key (user_id, division_key)
);

-- ---------- QR friends ----------------------------------------------------------------------------------
alter table users add column if not exists friend_code text;               -- 6 chars, made by the app on first use
create unique index if not exists users_friend_code_key on users(friend_code) where friend_code is not null;

create table if not exists friendships (
  id            serial primary key,
  requester_id  integer not null references users(id) on delete cascade,
  addressee_id  integer not null references users(id) on delete cascade,
  status        text not null default 'pending' check (status in ('pending','accepted','declined')),
  created_at    timestamptz not null default now(),
  responded_at  timestamptz,
  check (requester_id <> addressee_id)
);
-- one row per pair, whichever direction it was sent in
create unique index if not exists friendships_pair on friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index if not exists idx_friendships_addressee on friendships(addressee_id, status);

-- ---------- events: join QR + term; participants stay in signups --------------------------------------
alter table events  add column if not exists join_token text;               -- random, printed on posters
create unique index if not exists events_join_token_key on events(join_token) where join_token is not null;
alter table events  add column if not exists term_id integer references academic_terms(id);
update events set term_id = current_term_id() where term_id is null;
alter table events  alter column term_id set default current_term_id();
alter table signups add column if not exists joined_via text not null default 'app' check (joined_via in ('app','qr','walk_in'));

-- ---------- volunteer tasks + anti-cheat check-ins -------------------------------------------------------
create table if not exists volunteer_tasks (
  id             serial primary key,
  event_id       integer references events(id) on delete cascade,        -- null = standalone task
  division_key   text not null references divisions(key),
  term_id        integer not null references academic_terms(id) default current_term_id(),
  title          text not null check (length(title) between 2 and 80),   -- 'Stage Setup'
  hours          double precision not null check (hours >= 0.25 and hours <= 12),
  approval_mode  text not null default 'pending' check (approval_mode in ('pending','auto')),
  capacity       integer check (capacity is null or capacity between 1 and 500),
  is_active      boolean not null default true,
  created_by     integer references users(id) on delete set null,
  created_at     timestamptz not null default now()
);
create index if not exists idx_volunteer_tasks_event on volunteer_tasks(event_id);
create index if not exists idx_volunteer_tasks_division on volunteer_tasks(division_key, is_active);

alter table hour_logs add column if not exists task_id integer references volunteer_tasks(id) on delete set null;
alter table hour_logs add column if not exists term_id integer references academic_terms(id);
update hour_logs set term_id = current_term_id() where term_id is null;
alter table hour_logs alter column term_id set default current_term_id();
create index if not exists idx_hour_logs_term on hour_logs(term_id, status);

-- hour_logs.grant_type learns a third officer-less kind: a task check-in (rotating QR or PIN)
alter table hour_logs drop constraint if exists hour_logs_grant_type_check;
alter table hour_logs add constraint hour_logs_grant_type_check
  check (grant_type is null or grant_type in ('manual_president_grant','qr_checkin','task_checkin'));
-- an event-less row is either a President's grant or a standalone task check-in
alter table hour_logs drop constraint if exists hour_logs_event_or_grant_check;
alter table hour_logs add constraint hour_logs_event_or_grant_check check (
  event_id is not null
  or (grant_type = 'manual_president_grant' and grant_reason is not null and grant_date is not null and status in ('approved','rejected'))
  or (grant_type = 'task_checkin' and task_id is not null));

create table if not exists task_checkins (
  id            serial primary key,
  task_id       integer not null references volunteer_tasks(id) on delete cascade,
  user_id       integer not null references users(id) on delete cascade,
  hour_log_id   integer references hour_logs(id) on delete set null,
  method        text not null check (method in ('qr','pin','offline_qr')),
  token_window  bigint not null,                    -- which 45 s window the scanned token belonged to
  scanned_at    timestamptz not null,               -- device clock (offline queue); never trusted alone
  received_at   timestamptz not null default now(), -- server clock
  offline       boolean not null default false,     -- synced from the offline queue: always pending review
  unique (task_id, user_id)                         -- one check-in per member per task
);
create index if not exists idx_task_checkins_user on task_checkins(user_id);

-- ---------- lock the new tables to the server ------------------------------------------------------------
alter table academic_terms    enable row level security;
alter table divisions         enable row level security;
alter table division_members  enable row level security;
alter table division_messages enable row level security;
alter table division_reads    enable row level security;
alter table friendships       enable row level security;
alter table volunteer_tasks   enable row level security;
alter table task_checkins     enable row level security;
revoke all on academic_terms, divisions, division_members, division_messages, division_reads,
              friendships, volunteer_tasks, task_checkins from anon, authenticated;

commit;

-- Check it worked: 8 new tables, all with RLS on.
select relname as table_name, relrowsecurity as rls_on from pg_class
 where relname in ('academic_terms','divisions','division_members','division_messages','division_reads',
                   'friendships','volunteer_tasks','task_checkins') order by relname;
