-- Holyweed Work OS — Claude assistant: nightly summaries (migration 52)
--
-- Each morning Claude writes a summary of yesterday (sales, expenses, staff,
-- checklists, hostel, stock) for the managers. One row per org per day;
-- re-running the same day replaces it. The manager chat stores nothing.
--
-- Run in the Supabase SQL editor AFTER 0051_expense_log.sql.

create table if not exists ai_daily_summaries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations (id) on delete cascade,
  summary_date date not null,
  body text not null,
  model text,
  created_at timestamptz not null default now(),
  unique (org_id, summary_date)
);

create index if not exists ai_daily_summaries_org_date_idx
  on ai_daily_summaries (org_id, summary_date desc);

alter table ai_daily_summaries enable row level security;

drop policy if exists "managers read ai daily summaries" on ai_daily_summaries;
create policy "managers read ai daily summaries" on ai_daily_summaries for select
  using (
    org_id in (
      select org_id from app_users
      where app_users.id = auth.uid() and app_users.role in ('owner', 'manager')
    )
  );

-- Check: should return one row, ai_daily_summaries.
select table_name from information_schema.tables where table_name = 'ai_daily_summaries';
