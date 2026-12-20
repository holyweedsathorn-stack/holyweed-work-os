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

-- The reference photos uploaded before 0060 were taken at Sathorn (they
-- show its glass door, mat and wood floor). Make them Sathorn's own, so
-- Sukhumvit 22 photos are no longer checked against Sathorn's layout.
insert into checklist_reference_photos (org_id, item_id, branch_id, photo_path)
select i.org_id, i.id, b.id, i.reference_photo_path
from shift_checklist_items i
join branches b on b.org_id = i.org_id and b.name ilike 'sathorn%'
where i.reference_photo_path is not null
on conflict (item_id, branch_id) do nothing;

update shift_checklist_items set reference_photo_path = null
where reference_photo_path is not null
  and exists (
    select 1 from checklist_reference_photos r
    where r.item_id = shift_checklist_items.id and r.photo_path = shift_checklist_items.reference_photo_path
  );

notify pgrst, 'reload schema';
