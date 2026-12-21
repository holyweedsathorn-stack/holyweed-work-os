-- Holyweed Work OS — licences, permits and documents that expire (migration 66)
--
-- One row per thing that expires: the cannabis licence, hotel licence,
-- liquor and tobacco licences, signage tax, fire inspection, insurance, and
-- staff work permits and visas. Each belongs to a shop, a staff member, or
-- the whole business. Managers get a reminder 60, 30, 14, 7 and 1 day
-- before the expiry date, on the day, and weekly while it stays expired.
--
-- Run in the Supabase SQL editor AFTER 0065_sales_targets.sql.

create table if not exists compliance_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  name text not null,
  category text not null default 'licence' check (category in ('licence', 'permit', 'tax', 'insurance', 'safety', 'staff', 'other')),
  branch_id uuid references branches (id) on delete cascade,
  employee_id uuid references employees (id) on delete cascade,
  reference text,
  expires_on date not null,
  notes text,
  -- Last reminder sent, so the daily job sends each step once.
  last_reminded_on date,
  archived boolean not null default false,
  updated_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists compliance_items_org_idx on compliance_items (org_id, expires_on);

alter table compliance_items enable row level security;

drop policy if exists "managers read compliance items" on compliance_items;
create policy "managers read compliance items" on compliance_items for select
  using (org_id = current_org_id() and is_manager());

select 'compliance_items ready' as status, count(*) as items from compliance_items;
