-- Holyweed Work OS — monthly sales targets per shop (migration 65)
--
-- A manager sets one target per shop per month. The app splits it across
-- the days by weekday, using the last 8 weeks of sales, so a Saturday gets
-- a bigger share than a Monday. Staff see their shop's progress on the
-- Shift tab (read through a server action, so no staff policy is needed).
--
-- Run in the Supabase SQL editor AFTER 0064_stock_counts.sql.

create table if not exists sales_targets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  branch_id uuid not null references branches (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  amount numeric(12, 2) not null check (amount > 0),
  updated_by_name text,
  updated_at timestamptz not null default now(),
  unique (branch_id, month)
);

alter table sales_targets enable row level security;

drop policy if exists "managers read sales targets" on sales_targets;
create policy "managers read sales targets" on sales_targets for select
  using (org_id = current_org_id() and is_manager());

select 'sales_targets ready' as status, count(*) as targets from sales_targets;
