-- Holyweed Work OS — rename the shifts (migration 47)
--
-- Display names only. The codes (open / mid / close) stay the same, so the
-- roster, clock-in, checklists and KPI are unaffected.
--   open  01:00-10:00  ->  Midnight
--   mid   09:00-18:00  ->  Morning
--   close 17:00-02:00  ->  Evening
--
-- Run in the Supabase SQL editor AFTER 0046_shift_checklists.sql.

update shift_types set label = case code
  when 'open'  then 'Midnight'
  when 'mid'   then 'Morning'
  when 'close' then 'Evening'
end
where code in ('open', 'mid', 'close');
