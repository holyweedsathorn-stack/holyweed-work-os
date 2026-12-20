-- Holyweed Work OS — staff who work at both shops (migration 55)
--
-- An employee's branch is their home shop. Rostered shifts already carry
-- their own shop, so working both shops was fine on rostered days; but on an
-- unrostered clock-in the app assumed the home shop and the location check
-- blocked them at the other one. With works_both_shops set, an unrostered
-- clock-in uses whichever shop the phone is nearest to, and the Team and
-- Schedule pages show them under both shops. branch_id stays as the fallback
-- (no location, or nothing else to go on).
--
-- Run in the Supabase SQL editor after 0054_management_expenses.sql.

alter table employees
  add column if not exists works_both_shops boolean not null default false;
