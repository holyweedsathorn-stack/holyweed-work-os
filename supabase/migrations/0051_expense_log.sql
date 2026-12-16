-- Holyweed Work OS — expense log, synced with the Google Sheet (migration 51)
--
-- Staff log each expense on their shift (amount, category, what it was,
-- receipt photo). Each one is one row here and one row on the branch's
-- Google Sheet ("Expenses log" tab), kept in step by a small Apps Script
-- on the sheet (see docs/expenses-google-sheet.md). Rows typed straight
-- into the sheet come in here too. Daily totals per category are rolled
-- up into the existing `expenses` table (source 'log'), so the dashboard
-- and monthly report pick them up.
--
-- Receipt photos are shared to the LINE group and deleted from the app
-- after 2 months.
--
-- Run in the Supabase SQL editor AFTER 0050_received_items_photo_cleanup.sql.

create table if not exists expense_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  branch_id uuid not null references branches (id) on delete cascade,
  expense_date date not null,
  category text not null check (category in ('operating', 'cogs', 'salary', 'other')),
  amount numeric(12, 2) not null check (amount > 0),
  description text,
  receipt_path text,
  logged_by uuid references employees (id) on delete set null,
  logged_by_name text not null,
  -- 'app' = logged in the Work OS, 'sheet' = typed into the Google Sheet.
  source text not null default 'app' check (source in ('app', 'sheet')),
  -- Set once the row has been seen on the sheet. Rows never seen there are
  -- sent to the sheet on the next sync; rows seen there and later deleted
  -- from the sheet are deleted here.
  sheet_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists expense_entries_branch_date_idx
  on expense_entries (org_id, branch_id, expense_date desc);

alter table expense_entries enable row level security;

drop policy if exists "managers read expense entries" on expense_entries;
create policy "managers read expense entries" on expense_entries for select
  using (
    org_id in (
      select org_id from app_users
      where app_users.id = auth.uid() and app_users.role in ('owner', 'manager')
    )
  );

insert into storage.buckets (id, name, public)
values ('expense-receipts', 'expense-receipts', false)
on conflict (id) do nothing;
