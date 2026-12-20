-- Holyweed Work OS — managers fix clock times (migration 57)
--
-- Managers can now clock someone out who forgot, and correct a clock-in or
-- clock-out time, from the Hours page. Every change is recorded on the
-- entry: who made it, when, why, and the times as the staff member first
-- recorded them (kept from the first fix, never overwritten).
--
-- Run in the Supabase SQL editor after 0056_managers_can_clock_in.sql.

alter table time_entries add column if not exists edited_at timestamptz;
alter table time_entries add column if not exists edited_by uuid references auth.users (id) on delete set null;
alter table time_entries add column if not exists edited_by_name text;
alter table time_entries add column if not exists edit_note text;
alter table time_entries add column if not exists original_clock_in timestamptz;
alter table time_entries add column if not exists original_clock_out timestamptz;

notify pgrst, 'reload schema';
