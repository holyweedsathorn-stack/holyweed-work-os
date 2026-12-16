-- Holyweed Work OS — one photo per checklist task (migration 48)
--
-- Shift checklists used to take one photo for the whole list. Now every
-- ticked task gets its own photo. item_photos maps task id -> storage path;
-- photo_path still holds the first one so nothing that reads it breaks.
--
-- Run in the Supabase SQL editor AFTER 0047_shift_names.sql.

alter table shift_checklist_submissions
  add column if not exists item_photos jsonb not null default '{}'::jsonb;
