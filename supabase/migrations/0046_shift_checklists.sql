-- Holyweed Work OS — shift checklists with photo proof (migration 46)
--
-- Replaces the paper checklists staff photographed into the LINE group.
-- Four checklists (shop floor, toilet, hostel check-in/out, hostel
-- cleaning), each done per shift. A checklist is submitted ONCE per branch
-- per shift, with the tasks ticked and a photo as proof. The photo is
-- required: a submission without one is refused, so "completed" and "photo
-- sent" are the same event and the KPI counts them as one.
--
-- Run in the Supabase SQL editor AFTER 0045_bistro_monthly_costs.sql.

create table if not exists shift_checklists (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  code text not null,
  title text not null,
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, code)
);

create table if not exists shift_checklist_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  checklist_id uuid not null references shift_checklists (id) on delete cascade,
  section text not null,
  title text not null,
  standard text,
  sort_order int not null default 0,
  active boolean not null default true
);
create index if not exists shift_checklist_items_idx on shift_checklist_items (checklist_id, sort_order);

-- One row = one checklist finished for one branch's shift. The unique key
-- is what stops two people on the same shift both submitting it.
create table if not exists shift_checklist_submissions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  branch_id uuid not null references branches (id) on delete cascade,
  checklist_id uuid not null references shift_checklists (id) on delete cascade,
  shift_anchor_date date not null,
  shift_code text not null check (shift_code in ('open', 'mid', 'close')),
  submitted_by uuid not null references employees (id) on delete cascade,
  submitted_by_name text not null,
  ticked_item_ids uuid[] not null default '{}',
  total_items int not null check (total_items > 0),
  photo_path text not null,
  note text,
  on_time boolean not null,
  submitted_at timestamptz not null default now(),
  unique (branch_id, checklist_id, shift_anchor_date, shift_code)
);
create index if not exists shift_checklist_submissions_idx
  on shift_checklist_submissions (org_id, shift_anchor_date desc);

alter table shift_checklists enable row level security;
alter table shift_checklist_items enable row level security;
alter table shift_checklist_submissions enable row level security;

-- Everyone in the org can read; all writes go through server actions that
-- check the caller first (same pattern as the other staff features).
drop policy if exists "read own org" on shift_checklists;
create policy "read own org" on shift_checklists for select using (org_id = current_org_id());
drop policy if exists "read own org" on shift_checklist_items;
create policy "read own org" on shift_checklist_items for select using (org_id = current_org_id());
drop policy if exists "read own org" on shift_checklist_submissions;
create policy "read own org" on shift_checklist_submissions for select using (org_id = current_org_id());

insert into storage.buckets (id, name, public)
values ('checklist-photos', 'checklist-photos', false)
on conflict (id) do nothing;

-- Seed the four checklists from the paper forms, for every organization.
insert into shift_checklists (org_id, code, title, sort_order)
select o.id, t.code, t.title, t.sort_order
from organizations o
cross join (values
  ('shop', 'Shop floor & counter', 1),
  ('toilet', 'Toilet & restroom', 2),
  ('hostel_checkin', 'Hostel check-in & check-out', 3),
  ('hostel_cleaning', 'Hostel cleaning, rooftop & room turnover', 4)
) as t(code, title, sort_order)
on conflict (org_id, code) do nothing;

insert into shift_checklist_items (org_id, checklist_id, section, title, standard, sort_order)
select c.org_id, c.id, t.section, t.title, t.standard, t.sort_order
from shift_checklists c
join (values
  ('shop', 'Entrance, glass & customer lounge', 'Glass doors, windows & entrance mat', 'Wipe entrance glass free of fingerprints, sanitize door handles, and vacuum/shake out door mat.', 1),
  ('shop', 'Entrance, glass & customer lounge', 'Seating, tables & lounge surfaces', 'Clear used items, wipe down tables/sofas, sanitize ashtrays/trays, and arrange cushions neatly.', 2),
  ('shop', 'Display cases, counters & equipment', 'Glass display cases & jars', 'Clean glass tops/fronts inside and out; wipe product jars and align labels neatly.', 3),
  ('shop', 'Display cases, counters & equipment', 'Service counter, POS & scales', 'Sanitize counter surfaces, POS screen, card terminal, digital scales, and rolling trays.', 4),
  ('shop', 'Display cases, counters & equipment', 'Air purifiers, AC & lighting', 'Wipe air purifier exterior, check filter indicator, verify AC temperature, and inspect shop lights.', 5),
  ('shop', 'Display cases, counters & equipment', 'Packaging & counter supplies', 'Restock bags, cones, lighters, stickers, napkins, and menus; organize behind-counter drawers.', 6),
  ('shop', 'Floors, waste & closing security', 'Sweep & mop shop floor (1st floor & stairs)', 'Sweep all corners, under displays, and stairs; mop with floor cleaner and let dry completely.', 7),
  ('shop', 'Floors, waste & closing security', 'Empty all shop trash bins', 'Empty customer and behind-counter bins, tie bags tightly, take to disposal area, and replace liners.', 8),
  ('shop', 'Floors, waste & closing security', 'Cash drawer, walkthrough & lockup', 'Count cash drawer at close, store inventory securely, turn off non-essential electronics/lights, and lock doors.', 9),
  ('toilet', 'Restock & supplies', 'Refill toilet paper', 'Ensure holder is stocked and at least one backup roll is available.', 1),
  ('toilet', 'Restock & supplies', 'Refill hand soap & paper towels', 'Top up soap dispenser and restock paper towels/hand drying tissues.', 2),
  ('toilet', 'Sanitize & clean fixtures', 'Disinfect high-touch surfaces', 'Sanitize door handles (inside & out), locks, light switches, flush lever/button, and faucet taps.', 3),
  ('toilet', 'Sanitize & clean fixtures', 'Scrub & sanitize toilet bowl', 'Apply toilet cleaner inside the bowl, scrub thoroughly under the rim, and flush.', 4),
  ('toilet', 'Sanitize & clean fixtures', 'Wipe toilet exterior', 'Disinfect and dry the seat (top & bottom), lid, tank, and exterior base.', 5),
  ('toilet', 'Sanitize & clean fixtures', 'Clean sink, countertop & mirror', 'Scrub sink basin, wipe down counter edges, and polish mirror free of water spots.', 6),
  ('toilet', 'Waste, floor & final inspection', 'Empty trash bin', 'Empty waste bin when over half full or at shift end; replace with a clean liner.', 7),
  ('toilet', 'Waste, floor & final inspection', 'Sweep & mop floor', 'Sweep debris and mop with disinfectant solution, paying close attention around the toilet base.', 8),
  ('toilet', 'Waste, floor & final inspection', 'Odor, ventilation & leak check', 'Verify exhaust fan/air freshener is working, floor drain is clear, and no water leaks exist.', 9),
  ('hostel_checkin', 'Guest check-in (arrival procedure)', 'Verify booking & photo ID / passport', 'Confirm reservation in PMS, scan/photograph valid guest passport or ID, and verify payment balance.', 1),
  ('hostel_checkin', 'Guest check-in (arrival procedure)', 'Collect deposit & explain house rules', 'Collect key/room deposit, brief guest on check-out time, quiet hours, Wi-Fi, and smoking/lounge policy.', 2),
  ('hostel_checkin', 'Guest check-in (arrival procedure)', 'Assign bed/room & issue key/access', 'Provide keycard/lock code, confirm locker/storage space, and guide guest to room and shared restrooms.', 3),
  ('hostel_checkin', 'Guest check-in (arrival procedure)', 'Update PMS & daily group log', 'Mark guest checked-in on PMS and note late arrivals, extensions, or special requests in the daily report group.', 4),
  ('hostel_checkin', 'Guest check-out & room inspection', 'Collect keys & return deposit', 'Verify keycard/key return, check room condition first, and refund deposit with guest sign-off.', 5),
  ('hostel_checkin', 'Guest check-out & room inspection', 'Lost-and-found belongings check', 'Inspect under bunks/beds, pillows, power outlets, lockers, and hooks; bag and label any left items.', 6),
  ('hostel_checkin', 'Guest check-out & room inspection', 'Damage, stain & maintenance inspection', 'Check mattress, linens, door locks, lights, AC/fan, and plumbing; report any damage immediately.', 7),
  ('hostel_checkin', 'Guest check-out & room inspection', 'Update room turnover status', 'Flag checked-out beds/rooms for housekeeping and confirm ready status before next guest arrival.', 8),
  ('hostel_cleaning', 'Dorms, private rooms & laundry turnover', 'Strip used linens & inspect mattress', 'Remove used bed sheets, pillowcases, blanket covers, and towels; check mattress protector for stains.', 1),
  ('hostel_cleaning', 'Dorms, private rooms & laundry turnover', 'Wash & dry bed sheets, pillowcases & blanket covers', 'Pre-treat stains, wash and dry all bed sheets, pillow covers, blanket/duvet covers, and towels; fold and restock linen shelf.', 2),
  ('hostel_cleaning', 'Dorms, private rooms & laundry turnover', 'Make beds & stage fresh towels', 'Fit clean bed sheets, pillowcases, and blanket covers tightly; plump pillows and place fresh towel on bed.', 3),
  ('hostel_cleaning', 'Dorms, private rooms & laundry turnover', 'Wipe bunks, lockers & room surfaces', 'Sanitize bed frames, ladders, reading lights, power outlets, side tables, lockers, and window sills.', 4),
  ('hostel_cleaning', 'Dorms, private rooms & laundry turnover', 'Sweep, mop & empty room bins', 'Sweep and mop room floors (including under bunks), empty room trash bins, and replace liners.', 5),
  ('hostel_cleaning', 'Rooftop, shared lounge, hallways & stairwells', 'Clean rooftop terrace, furniture & ashtrays', 'Sweep rooftop floor and drains, wipe outdoor tables/chairs, empty ashtrays & bins, and secure cushions/lights at close.', 6),
  ('hostel_cleaning', 'Rooftop, shared lounge, hallways & stairwells', 'Sanitize high-touch hallway & stair spots', 'Wipe stair handrails, room door handles, keypads/locks, and light switches across all floors.', 7),
  ('hostel_cleaning', 'Rooftop, shared lounge, hallways & stairwells', 'Tidy common lounge & pantry/water station', 'Clear cups/trash, wipe tables and seating, restock drinking water/cups, and tidy shared surfaces.', 8),
  ('hostel_cleaning', 'Rooftop, shared lounge, hallways & stairwells', 'Sweep & mop hallways & stairs', 'Sweep dust/debris from all landings and stairs, mop with floor cleaner, and ensure dry walkways.', 9),
  ('hostel_cleaning', 'Rooftop, shared lounge, hallways & stairwells', 'Empty common bins & check AC / ventilation', 'Empty hallway/lounge bins, replace liners, verify AC/exhaust fans are clean and running smoothly.', 10)
) as t(code, section, title, standard, sort_order) on t.code = c.code
where not exists (select 1 from shift_checklist_items i where i.checklist_id = c.id);
