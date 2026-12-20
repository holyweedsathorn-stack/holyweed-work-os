-- Holyweed Work OS — daily shop sales logged by staff (migration 53)
--
-- Until now the shops' daily sales only reached the app when a manager
-- uploaded the Silom "Sales by Date" export, and some days that got
-- forgotten. Now whoever is on shift types in the day's totals at closing
-- (cash, card, PromptPay, delivery — read off Silom's end-of-day report).
--
-- They also count the cash in the drawer (float taken out) and take a photo
-- of the Silom end-of-day report.
--
-- Kept in its own table rather than written over sales_daily, so both
-- figures survive: Silom stays the official number when it's imported, the
-- staff figures fill the gap when it isn't (the app copies them into
-- sales_daily with source 'staff' only while no Silom row exists), and the
-- Import sales page flags any day where the two disagree.
--
-- One row per branch per day: re-entering the same day (a correction, or
-- the next shift catching up) updates it rather than adding a duplicate.
--
-- Run in the Supabase SQL editor AFTER 0052_shift_swap_schedule.sql.

create table if not exists shop_sales_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  branch_id uuid not null references branches (id) on delete cascade,
  sale_date date not null,

  cash numeric(12, 2) not null default 0 check (cash >= 0),
  card numeric(12, 2) not null default 0 check (card >= 0),
  promptpay numeric(12, 2) not null default 0 check (promptpay >= 0),
  delivery numeric(12, 2) not null default 0 check (delivery >= 0),

  -- Cash actually counted in the drawer at closing, with the starting float
  -- taken out. Compared with Silom's cash figure: the bank statement can't
  -- show cash going missing, so this is the only check on it.
  cash_counted numeric(12, 2) not null check (cash_counted >= 0),

  -- Photo of Silom's end-of-day report, in the private shop-sales-reports
  -- bucket. Lets a manager see what the report said when figures disagree.
  report_photo_path text not null,

  notes text,

  recorded_by_employee_id uuid references employees (id) on delete set null,
  recorded_by_name text not null,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (branch_id, sale_date)
);

create index if not exists shop_sales_log_org_idx
  on shop_sales_log (org_id, sale_date desc);

alter table shop_sales_log enable row level security;

-- Managers read it in the app. Staff write through a server action using the
-- admin client after requireEmployee() (same as bistro_sales_daily), so no
-- staff insert policy is needed.
drop policy if exists "managers read shop sales log" on shop_sales_log;
create policy "managers read shop sales log" on shop_sales_log for select
  using (org_id = current_org_id() and is_manager());

-- Private bucket for the Silom report photos. Uploads and signed links go
-- through the server with the admin client, so no storage policies needed.
insert into storage.buckets (id, name, public)
values ('shop-sales-reports', 'shop-sales-reports', false)
on conflict (id) do nothing;
