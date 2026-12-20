-- Holyweed Work OS — management expenses (migration 54)
--
-- Management (owners and managers) pay most bills out of the separate
-- expenses bank account. They now log those expenses in the app too, on the
-- Expenses page, with a receipt photo, so the account's statement can be
-- checked against them at month end.
--
-- Same expense_entries table as the staff expense log, plus:
--   * logged_by_user: the management account that logged it. Staff entries
--     keep using logged_by (their employee record) and leave this null.
--   * paid_from: how management paid it — the expenses account, the company
--     card, or cash. Null for staff entries (paid from the shop).
--   * branch_id may now be null, meaning "Shared": a cost for both shops
--     (accountant, software, owner costs). The monthly figures split it
--     evenly between the shops. Only management entries can be Shared.
--
-- Management entries are not sent to the shops' Google Sheets, and their
-- receipts are kept (the 60-day photo cleanup only applies to staff ones,
-- which are shared to LINE).
--
-- Run in the Supabase SQL editor after 0052_shift_swap_schedule.sql. It
-- doesn't depend on 0053_shop_sales_log.sql; either can go first.

alter table expense_entries
  add column if not exists logged_by_user uuid references auth.users (id) on delete set null;

alter table expense_entries
  add column if not exists paid_from text
  check (paid_from in ('expenses_account', 'company_card', 'cash'));

alter table expense_entries alter column branch_id drop not null;

alter table expense_entries drop constraint if exists expense_entries_shared_by_management;
alter table expense_entries add constraint expense_entries_shared_by_management
  check (branch_id is not null or logged_by_user is not null);

create index if not exists expense_entries_org_date_idx
  on expense_entries (org_id, expense_date desc);
