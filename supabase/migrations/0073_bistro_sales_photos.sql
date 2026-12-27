-- Holy Bistro end-of-day sales: photos to back up the totals (till report,
-- counted cash, Grab / LINE MAN screens). Files go in the existing private
-- shop-sales-reports bucket. Existing days simply have none.
alter table public.bistro_sales_daily
  add column if not exists photo_paths text[] not null default '{}';
