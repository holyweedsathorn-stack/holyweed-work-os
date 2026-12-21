-- Holyweed Work OS — end-of-day sales: cash put in the money bag (migration 67)
--
-- Staff bag the notes at closing and leave the coins in the drawer, so the
-- counted cash and the cash that actually leaves the shop differ. This
-- records the bag; coins left in the drawer = cash_counted − cash_in_bag.
-- Nullable so days logged before this change stay valid; the app asks for it
-- on new entries.
--
-- Run in the Supabase SQL editor. Safe to run twice.

alter table public.shop_sales_log
  add column if not exists cash_in_bag numeric(12, 2) check (cash_in_bag >= 0);

select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'shop_sales_log' and column_name = 'cash_in_bag';
