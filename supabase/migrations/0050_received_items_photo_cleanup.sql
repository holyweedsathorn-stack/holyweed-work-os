-- Holyweed Work OS — received-item photos go to LINE (migration 50)
--
-- Staff now share each received-item / low-stock photo to the LINE report
-- group from their own LINE. The app only keeps a short-lived copy:
--   - Received: the photo is deleted after 2 days; the log line (who, what,
--     when) stays, without a photo.
--   - Low stock: kept for 1 month, then the whole entry is deleted.
-- A daily job does the deleting; storage_path is set to null once a photo
-- is gone, so this column must allow null.
--
-- Run in the Supabase SQL editor AFTER 0049_checklist_tasks_per_shift.sql.

alter table received_items alter column storage_path drop not null;
