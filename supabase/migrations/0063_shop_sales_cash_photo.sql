-- End-of-day sales: a photo of the counted cash, next to the Silom report photo.
-- Nullable so days logged before this change stay valid; the app requires it on new entries.
alter table public.shop_sales_log add column if not exists cash_photo_path text;

select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'shop_sales_log' and column_name = 'cash_photo_path';
