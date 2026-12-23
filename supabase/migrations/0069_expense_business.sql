-- Holyweed Work OS — expense log: which business it was for (migration 69)
--
-- A branch runs more than one business (Sathorn: the shop, Holy Hostel
-- Sathorn and Holy Bistro; Sukhumvit 22: the shop and its hostel). Staff and
-- management now say which one an expense was for, so the Finance page can
-- show each business's own costs. Older rows stay empty and are shared
-- between the branch's businesses by sales.
--
-- Run in the Supabase SQL editor. Safe to run twice.

alter table public.expense_entries
  add column if not exists business text check (business in ('shop', 'hostel', 'bistro'));

select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'expense_entries' and column_name = 'business';
