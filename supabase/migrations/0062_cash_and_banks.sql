-- Holyweed Work OS — cash and banking accounts (migration 62)
--
-- Box 2 of the Branch Manager Action Plan:
--   Bank A (incoming): OTA payouts and PromptPay. Krungthai, read from
--     statement PDFs on the Reconciliation page (already in bank_accounts).
--   Bank B (operations): bills, rent, buying. Entered by hand for now.
--   Bank C (card machine): card settlements and fees. Entered by hand.
--   Internal transfers A -> B: logged here, never counted as revenue.
--   Cash drawers (one per branch): a fixed float; cash above it is taken
--     out (bank deposit or handed to management) and logged by staff with
--     a photo. Daily closing: expected vs counted.
--
-- Run in the Supabase SQL editor after 0061_shop_ai_photo_mode.sql.

-- Accounts: what each one is for, and a starting balance for accounts
-- whose transactions are entered by hand.
alter table bank_accounts
  add column if not exists role text not null default 'other'
    check (role in ('incoming', 'operations', 'card', 'other'));
alter table bank_accounts add column if not exists opening_balance numeric(12, 2) not null default 0;
alter table bank_accounts add column if not exists opening_date date;
alter table bank_accounts add column if not exists active boolean not null default true;

-- The Krungthai account already in use is Bank A (incoming).
update bank_accounts set role = 'incoming'
where role = 'other'
  and (select count(*) from bank_accounts b2 where b2.org_id = bank_accounts.org_id) = 1;

-- Hand-entered transactions for accounts without statement uploads.
create table if not exists account_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  account_id uuid not null references bank_accounts (id) on delete cascade,
  entry_date date not null,
  direction text not null check (direction in ('in', 'out')),
  amount numeric(12, 2) not null check (amount > 0),
  kind text not null check (kind in (
    'card_settlement', 'card_fee', 'bill', 'rent', 'purchase', 'salary', 'cash_deposit', 'interest', 'other'
  )),
  note text,
  logged_by uuid references auth.users (id) on delete set null,
  logged_by_name text not null,
  created_at timestamptz not null default now()
);
create index if not exists account_entries_account_idx on account_entries (account_id, entry_date desc);

-- Money moved between the company's own accounts. Never revenue.
create table if not exists account_transfers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  from_account_id uuid not null references bank_accounts (id) on delete cascade,
  to_account_id uuid not null references bank_accounts (id) on delete cascade,
  transfer_date date not null,
  amount numeric(12, 2) not null check (amount > 0),
  note text,
  -- The matching line on an uploaded statement, once found.
  statement_txn_id uuid references bank_transactions (id) on delete set null,
  logged_by uuid references auth.users (id) on delete set null,
  logged_by_name text not null,
  created_at timestamptz not null default now(),
  check (from_account_id <> to_account_id)
);
create index if not exists account_transfers_org_idx on account_transfers (org_id, transfer_date desc);

-- Statement lines that are a transfer between our own accounts.
alter table bank_transactions drop constraint if exists bank_transactions_category_check;
alter table bank_transactions add constraint bank_transactions_category_check check (
  category in ('uncategorized', 'pos_sale', 'ota_payout', 'other', 'hostel_transfer', 'branch_transfer', 'internal_transfer')
);

-- One cash drawer per branch, with the float it keeps.
create table if not exists cash_drawers (
  branch_id uuid primary key references branches (id) on delete cascade,
  org_id uuid not null references organizations (id) on delete cascade,
  float_amount numeric(12, 2) not null default 0 check (float_amount >= 0),
  updated_at timestamptz not null default now()
);

-- Cash taken out of a drawer (bank deposit, handed to management) or
-- added to it (float top-up), with a photo of the slip or handover.
create table if not exists cash_movements (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  branch_id uuid not null references branches (id) on delete cascade,
  move_date date not null,
  kind text not null check (kind in ('bank_deposit', 'to_management', 'top_up')),
  amount numeric(12, 2) not null check (amount > 0),
  account_id uuid references bank_accounts (id) on delete set null,
  handed_to text,
  photo_path text,
  note text,
  recorded_by_employee_id uuid references employees (id) on delete set null,
  recorded_by_name text not null,
  confirmed_by_name text,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists cash_movements_branch_idx on cash_movements (branch_id, move_date desc);

-- Server-only tables (the app reads and writes them with the service key).
alter table account_entries enable row level security;
alter table account_transfers enable row level security;
alter table cash_drawers enable row level security;
alter table cash_movements enable row level security;

insert into storage.buckets (id, name, public)
values ('cash-movements', 'cash-movements', false)
on conflict (id) do nothing;

notify pgrst, 'reload schema';
