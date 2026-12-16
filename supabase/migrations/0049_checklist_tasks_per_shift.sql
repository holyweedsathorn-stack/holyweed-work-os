-- Holyweed Work OS — checklist tasks per shift (migration 49)
--
-- Every shift used to get all 36 tasks. Now each task says which shifts it
-- belongs to (open = Midnight, mid = Morning, close = Evening), and tasks
-- that only happen when there are guests (check-in/out, room turnover,
-- laundry) can be marked "Not needed" instead of needing a reason.
--
-- Safe to run while the current app is live: the app ignores these columns
-- until the new version is deployed.
--
-- Run in the Supabase SQL editor AFTER 0048_checklist_task_photos.sql.

alter table shift_checklist_items
  add column if not exists shifts text[] not null default '{open,mid,close}',
  add column if not exists optional boolean not null default false;

alter table shift_checklist_items drop constraint if exists shift_checklist_items_shifts_check;
alter table shift_checklist_items
  add constraint shift_checklist_items_shifts_check
  check (shifts <@ array['open', 'mid', 'close']::text[]);

-- Task ids marked "Not needed this shift" (no guests, no check-outs…).
alter table shift_checklist_submissions
  add column if not exists not_needed_item_ids uuid[] not null default '{}';

-- A list where every task was "Not needed" has no photo.
alter table shift_checklist_submissions alter column photo_path drop not null;

-- Starting split. Managers can change it later on the Checklists page.
update shift_checklist_items i
set shifts = t.shifts::text[], optional = t.optional
from shift_checklists c,
  (values
    -- Shop floor & counter
    ('shop', 'Glass doors, windows & entrance mat', '{mid}', false),
    ('shop', 'Seating, tables & lounge surfaces', '{open,mid,close}', false),
    ('shop', 'Glass display cases & jars', '{open}', false),
    ('shop', 'Service counter, POS & scales', '{open,mid,close}', false),
    ('shop', 'Air purifiers, AC & lighting', '{close}', false),
    ('shop', 'Packaging & counter supplies', '{open,mid,close}', false),
    ('shop', 'Sweep & mop shop floor (1st floor & stairs)', '{mid}', false),
    ('shop', 'Empty all shop trash bins', '{open,mid,close}', false),
    ('shop', 'Cash drawer, walkthrough & lockup', '{close}', false),
    -- Toilet & restroom
    ('toilet', 'Refill toilet paper', '{open,mid,close}', false),
    ('toilet', 'Refill hand soap & paper towels', '{open,mid,close}', false),
    ('toilet', 'Disinfect high-touch surfaces', '{open,mid,close}', false),
    ('toilet', 'Scrub & sanitize toilet bowl', '{open,mid,close}', false),
    ('toilet', 'Wipe toilet exterior', '{close}', false),
    ('toilet', 'Clean sink, countertop & mirror', '{close}', false),
    ('toilet', 'Empty trash bin', '{open,mid,close}', false),
    ('toilet', 'Sweep & mop floor', '{close}', false),
    ('toilet', 'Odor, ventilation & leak check', '{close}', false),
    -- Hostel check-in & check-out: every shift, but only when guests come or go
    ('hostel_checkin', 'Verify booking & photo ID / passport', '{open,mid,close}', true),
    ('hostel_checkin', 'Collect deposit & explain house rules', '{open,mid,close}', true),
    ('hostel_checkin', 'Assign bed/room & issue key/access', '{open,mid,close}', true),
    ('hostel_checkin', 'Update PMS & daily group log', '{open,mid,close}', true),
    ('hostel_checkin', 'Collect keys & return deposit', '{open,mid,close}', true),
    ('hostel_checkin', 'Lost-and-found belongings check', '{open,mid,close}', true),
    ('hostel_checkin', 'Damage, stain & maintenance inspection', '{open,mid,close}', true),
    ('hostel_checkin', 'Update room turnover status', '{open,mid,close}', true),
    -- Hostel cleaning, rooftop & room turnover
    ('hostel_cleaning', 'Strip used linens & inspect mattress', '{mid}', true),
    ('hostel_cleaning', 'Wash & dry bed sheets, pillowcases & blanket covers', '{mid}', true),
    ('hostel_cleaning', 'Make beds & stage fresh towels', '{mid}', true),
    ('hostel_cleaning', 'Wipe bunks, lockers & room surfaces', '{mid}', true),
    ('hostel_cleaning', 'Sweep, mop & empty room bins', '{mid}', true),
    ('hostel_cleaning', 'Clean rooftop terrace, furniture & ashtrays', '{close}', false),
    ('hostel_cleaning', 'Sanitize high-touch hallway & stair spots', '{open}', false),
    ('hostel_cleaning', 'Tidy common lounge & pantry/water station', '{open,mid,close}', false),
    ('hostel_cleaning', 'Sweep & mop hallways & stairs', '{mid}', false),
    ('hostel_cleaning', 'Empty common bins & check AC / ventilation', '{open,mid,close}', false)
  ) as t(code, title, shifts, optional)
where i.checklist_id = c.id
  and c.code = t.code
  and i.title = t.title;

-- Check: tasks per shift for each checklist.
select c.title,
  count(*) filter (where 'open' = any(i.shifts)) as midnight,
  count(*) filter (where 'mid' = any(i.shifts)) as morning,
  count(*) filter (where 'close' = any(i.shifts)) as evening,
  count(*) filter (where i.optional) as can_be_not_needed
from shift_checklist_items i
join shift_checklists c on c.id = i.checklist_id
where i.active
group by c.title, c.sort_order
order by c.sort_order;
