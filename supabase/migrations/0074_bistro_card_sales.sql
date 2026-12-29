-- Holy Bistro takes card payments too. Existing days keep 0 until corrected.
alter table public.bistro_sales_daily
  add column if not exists card numeric(12, 2) not null default 0 check (card >= 0);
