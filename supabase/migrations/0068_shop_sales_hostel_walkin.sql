-- Holyweed Work OS — end-of-day sales: hostel walk-in payments (migration 68)
--
-- Walk-in hostel guests pay at the shop and are rung through Silom, so their
-- money is already inside the Silom cash / card / PromptPay totals. These
-- columns record how much of each was hostel walk-ins, for the LINE report
-- and the finance pages. They never add to the Silom totals.
--
-- Run in the Supabase SQL editor. Safe to run twice.

alter table public.shop_sales_log
  add column if not exists hostel_walkin_cash numeric(12, 2) not null default 0 check (hostel_walkin_cash >= 0),
  add column if not exists hostel_walkin_card numeric(12, 2) not null default 0 check (hostel_walkin_card >= 0),
  add column if not exists hostel_walkin_promptpay numeric(12, 2) not null default 0 check (hostel_walkin_promptpay >= 0);

select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'shop_sales_log' and column_name like 'hostel_walkin_%';
