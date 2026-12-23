-- Holyweed Work OS — which business a team member works for (migration 70)
--
-- Staff are on a branch's payroll, but not all of them work in the shop:
-- Holy Bistro (at Sathorn) has its own staff. The Finance page charges each
-- person's salary to the business they work for. Everyone starts as 'shop'.
--
-- Run in the Supabase SQL editor. Safe to run twice.

alter table public.employees
  add column if not exists works_for text not null default 'shop' check (works_for in ('shop', 'hostel', 'bistro'));

select column_name, data_type, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'employees' and column_name = 'works_for';
