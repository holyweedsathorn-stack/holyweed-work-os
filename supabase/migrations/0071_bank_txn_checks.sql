-- Holyweed Work OS — checking every bank transaction (migration 71)
--
-- One row per bank transaction that someone has checked on the Money check
-- page: a payment out with its slip (photo or Google Drive link), or any
-- transaction explained with a note. Transactions with no row here, and no
-- matching logged expense, are the ones still to check.
--
-- Run in the Supabase SQL editor. Safe to run twice.

create table if not exists public.bank_txn_checks (
  transaction_id uuid primary key references public.bank_transactions (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  slip_path text,              -- photo in the expense-receipts bucket (bank-slips/...)
  drive_url text,              -- or a Google Drive link to the slip
  note text,                   -- what it was for / why there's no slip
  business text check (business in ('shop', 'hostel', 'bistro', 'shared')),
  branch_id uuid references public.branches (id) on delete set null,
  checked_by_name text not null,
  checked_at timestamptz not null default now()
);

alter table public.bank_txn_checks enable row level security;

drop policy if exists "managers read bank txn checks" on public.bank_txn_checks;
create policy "managers read bank txn checks" on public.bank_txn_checks for select
  using (org_id = current_org_id() and is_manager());

select count(*) as bank_txn_checks_rows from public.bank_txn_checks;
