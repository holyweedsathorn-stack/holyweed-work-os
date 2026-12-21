-- Holyweed Work OS — end-of-day sales: money bag and profit (migration 67)
--
-- Staff bag the notes at closing and leave the coins in the drawer, so the
-- counted cash and the cash that actually leaves the shop differ. This
-- records the bag; coins left in the drawer = cash_counted − cash_in_bag.
-- Nullable so days logged before this change stay valid; the app asks for it
-- on new entries.
--
-- Also Silom's "Hostel OTA" payment type (Sathorn rings OTA-paid hostel
-- stays through the shop POS), and the day's profit as shown on Silom's end-of-day report (optional),
-- for the LINE report staff send after logging.
--
-- Run in the Supabase SQL editor. Safe to run twice.

alter table public.shop_sales_log
  add column if not exists cash_in_bag numeric(12, 2) check (cash_in_bag >= 0),
  add column if not exists profit numeric(12, 2),
  add column if not exists hostel_ota numeric(12, 2) not null default 0 check (hostel_ota >= 0);

select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'shop_sales_log' and column_name in ('cash_in_bag', 'profit', 'hostel_ota');
