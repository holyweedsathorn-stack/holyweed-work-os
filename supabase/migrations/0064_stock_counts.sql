-- Holyweed Work OS — weekly flower stock count and shrinkage (migration 64)
--
-- Staff count each flower strain in grams once a week (blind: they don't see
-- what the app expects). The app works out what should have been there:
--
--   expected = last count + deliveries + transfers in − transfers out
--              − waste/samples − sold (Silom "Sales by product" import)
--
-- and shrinkage = expected − counted, in grams and baht.
--
-- Run in the Supabase SQL editor AFTER 0063_shop_sales_cash_photo.sql.

-- What gets counted: one row per flower strain (shared by both shops).
create table if not exists stock_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  name text not null,
  -- Selling price per gram, used for the baht value of a loss when Silom's
  -- sales don't give one.
  price_per_gram numeric(10, 2),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (org_id, name)
);

-- Which Silom products sell this strain, and how many grams one unit is
-- (a "1g" product = 1, a "3.5g bag" = 3.5).
create table if not exists stock_item_products (
  stock_item_id uuid not null references stock_items (id) on delete cascade,
  product_id uuid not null references products (id) on delete cascade,
  grams_per_unit numeric(8, 3) not null default 1 check (grams_per_unit > 0),
  primary key (stock_item_id, product_id),
  -- A Silom product counts towards one strain only.
  unique (product_id)
);

-- Stock coming in or going out other than sales.
create table if not exists stock_movements (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  branch_id uuid not null references branches (id) on delete cascade,
  stock_item_id uuid not null references stock_items (id) on delete cascade,
  kind text not null check (kind in ('delivery', 'transfer_in', 'transfer_out', 'waste')),
  grams numeric(10, 2) not null check (grams > 0),
  moved_on date not null,
  note text,
  recorded_by_name text not null,
  recorded_by_employee_id uuid references employees (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists stock_movements_branch_date_idx
  on stock_movements (org_id, branch_id, moved_on desc);

-- One count per shop per day (re-submitting replaces it).
create table if not exists stock_counts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  branch_id uuid not null references branches (id) on delete cascade,
  counted_on date not null,
  counted_by_name text not null,
  counted_by_employee_id uuid references employees (id) on delete set null,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (branch_id, counted_on)
);

create index if not exists stock_counts_branch_idx
  on stock_counts (org_id, branch_id, counted_on desc);

create table if not exists stock_count_lines (
  count_id uuid not null references stock_counts (id) on delete cascade,
  stock_item_id uuid not null references stock_items (id) on delete cascade,
  grams numeric(10, 2) not null check (grams >= 0),
  primary key (count_id, stock_item_id)
);

-- Managers read everything; all writes go through the app's server actions.
alter table stock_items enable row level security;
alter table stock_item_products enable row level security;
alter table stock_movements enable row level security;
alter table stock_counts enable row level security;
alter table stock_count_lines enable row level security;

drop policy if exists "managers read stock items" on stock_items;
create policy "managers read stock items" on stock_items for select
  using (org_id in (select org_id from app_users where app_users.id = auth.uid() and app_users.role in ('owner', 'manager')));

drop policy if exists "managers read stock item products" on stock_item_products;
create policy "managers read stock item products" on stock_item_products for select
  using (stock_item_id in (select id from stock_items));

drop policy if exists "managers read stock movements" on stock_movements;
create policy "managers read stock movements" on stock_movements for select
  using (org_id in (select org_id from app_users where app_users.id = auth.uid() and app_users.role in ('owner', 'manager')));

drop policy if exists "managers read stock counts" on stock_counts;
create policy "managers read stock counts" on stock_counts for select
  using (org_id in (select org_id from app_users where app_users.id = auth.uid() and app_users.role in ('owner', 'manager')));

drop policy if exists "managers read stock count lines" on stock_count_lines;
create policy "managers read stock count lines" on stock_count_lines for select
  using (count_id in (select id from stock_counts));

-- Check: should list the five new tables.
select table_name from information_schema.tables
where table_schema = 'public' and table_name like 'stock_%'
order by table_name;
