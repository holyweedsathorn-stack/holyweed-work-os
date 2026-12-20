-- Holyweed Work OS — managers who also work shifts (migration 56)
--
-- Until now a login was either staff (linked to an employee record, clocks
-- in) or owner/manager (no employee record, never clocks in), enforced on
-- both app_users and invites. Shift managers like Naing One need both: the
-- management pages and the clock. Staff still must have an employee record;
-- owners and managers may now have one or not.
--
-- The rest already works for them: time_entries policies allow managers,
-- and current_employee_id() reads app_users.employee_id whatever the role.
--
-- Run in the Supabase SQL editor after 0055_employee_both_shops.sql.

alter table app_users drop constraint if exists app_users_staff_needs_employee;
alter table app_users add constraint app_users_staff_needs_employee
  check (role <> 'staff' or employee_id is not null);

alter table invites drop constraint if exists invites_staff_needs_employee;
alter table invites add constraint invites_staff_needs_employee
  check (role <> 'staff' or employee_id is not null);
