-- Holyweed Work OS — AI check of checklist photos (migration 58)
--
-- Each checklist task photo is checked by AI (Claude Haiku 5.5) as staff
-- take it: does it show what the task asks for? A rejected photo has to be
-- retaken; after 3 rejections for the same task the person may send it
-- anyway, and it's flagged for a manager.
--
-- * reference_photo_path: a manager's example photo for a task (the angle and
--   what should be in view). The AI compares staff photos against it.
-- * checklist_photo_checks: one row per checked photo, so the server (not the
--   phone) decides whether a photo passed and how many tries there were.
-- * ai_flagged on a submission: task id -> the AI's reason, for photos sent
--   anyway after 3 rejections.
--
-- Run in the Supabase SQL editor after 0057_time_entry_fixes.sql.

alter table shift_checklist_items add column if not exists reference_photo_path text;

alter table shift_checklist_submissions
  add column if not exists ai_flagged jsonb not null default '{}'::jsonb;

create table if not exists checklist_photo_checks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  employee_id uuid references employees (id) on delete set null,
  item_id uuid not null references shift_checklist_items (id) on delete cascade,
  photo_path text not null unique,
  verdict text not null check (verdict in ('match', 'mismatch', 'unchecked')),
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists checklist_photo_checks_tries_idx
  on checklist_photo_checks (org_id, item_id, employee_id, created_at);

-- Server-only table (the app reads and writes it with the service key).
alter table checklist_photo_checks enable row level security;

notify pgrst, 'reload schema';
