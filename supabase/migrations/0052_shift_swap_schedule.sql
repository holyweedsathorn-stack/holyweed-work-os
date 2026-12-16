-- Holyweed Work OS — shift swaps update the schedule (migration 52)
--
-- A swap request now names the exact shifts from the roster, so approving it
-- can move them:
--   * cover: the colleague takes my shift (swap_other_shift_id is null)
--   * swap:  the colleague takes my shift and I take theirs
-- Older free-text swap requests (no swap_shift_id) are left as they were.
--
-- Run in the Supabase SQL editor AFTER 0051_expense_log.sql.

alter table approvals add column if not exists swap_shift_id uuid
  references shifts (id) on delete set null;
alter table approvals add column if not exists swap_with_employee_id uuid
  references employees (id) on delete set null;
alter table approvals add column if not exists swap_other_shift_id uuid
  references shifts (id) on delete set null;
-- When approval moved the shifts on the schedule.
alter table approvals add column if not exists swap_applied_at timestamptz;

-- Check: should list the 4 new columns.
select column_name from information_schema.columns
where table_name = 'approvals' and column_name like 'swap%'
order by column_name;
