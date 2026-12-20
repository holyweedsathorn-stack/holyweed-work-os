-- Holyweed Work OS — manager routine (migration 59)
--
-- The Manager routine page: the daily, weekly and monthly checks from the
-- Branch Manager Action Plan. One row = one item ticked for one period
-- (a day, an ISO week starting Monday, or a month), with who ticked it.
--
-- Run in the Supabase SQL editor after 0058_checklist_photo_ai.sql.

create table if not exists manager_routine_checks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  item_key text not null,
  -- 2026-12-20 (daily), 2026-12-14 (weekly: the Monday), 2026-12 (monthly)
  period_key text not null,
  done_by uuid references auth.users (id) on delete set null,
  done_by_name text,
  done_at timestamptz not null default now(),
  note text,
  unique (org_id, item_key, period_key)
);

-- Server-only table (the app reads and writes it with the service key).
alter table manager_routine_checks enable row level security;

notify pgrst, 'reload schema';
