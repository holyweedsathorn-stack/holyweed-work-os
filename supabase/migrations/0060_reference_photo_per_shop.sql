-- Holyweed Work OS — checklist reference photos per shop (migration 60)
--
-- Sathorn and Sukhumvit 22 look different (Sukhumvit 22's entrance is a
-- glass shop front, no mat), so one reference photo per task doesn't fit
-- both. A task can now have one reference photo per branch; the AI checks
-- a staff photo against their own shop's one. The old per-task photo
-- (shift_checklist_items.reference_photo_path) stays as the fallback for a
-- shop without its own.
--
-- Run in the Supabase SQL editor after 0059_manager_routine.sql.

create table if not exists checklist_reference_photos (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  item_id uuid not null references shift_checklist_items (id) on delete cascade,
  branch_id uuid not null references branches (id) on delete cascade,
  photo_path text not null,
  created_at timestamptz not null default now(),
  unique (item_id, branch_id)
);

-- Server-only table (the app reads and writes it with the service key).
alter table checklist_reference_photos enable row level security;

notify pgrst, 'reload schema';
