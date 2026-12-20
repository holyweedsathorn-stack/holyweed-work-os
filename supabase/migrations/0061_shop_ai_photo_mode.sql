-- Holyweed Work OS — AI photo check mode per shop (migration 61)
--
-- true  = a photo the AI says doesn't match must be retaken (after 3 tries
--         it can be sent anyway, flagged for a manager). The default.
-- false = "flag only": every photo is accepted; ones the AI doubts are
--         flagged for a manager. For a shop whose reference photos aren't
--         set up yet. Managers switch it in Shift checklists → Tasks per shift.
--
-- Run in the Supabase SQL editor after 0060_reference_photo_per_shop.sql.

alter table branches
  add column if not exists checklist_ai_blocks boolean not null default true;

-- Sukhumvit 22 starts on "flag only" until its reference photos are added.
update branches set checklist_ai_blocks = false where name ilike 'sukhumvit%';

notify pgrst, 'reload schema';
