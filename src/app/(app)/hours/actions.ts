"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";

type Result = { ok: true } | { ok: false; error: string };

/** Longest shift a fix may record. */
const MAX_SHIFT_HOURS = 16;

/** "YYYY-MM-DDTHH:MM" from a datetime-local input, read as Bangkok time. */
function parseBangkok(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const d = new Date(`${value}:00+07:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Clock someone out, or correct a shift's clock-in / clock-out time.
 *
 * formData: entryId, clockIn ("YYYY-MM-DDTHH:MM", Bangkok), clockOut (same,
 * or empty to leave a shift that's still going open), note (why).
 *
 * Records who made the change and keeps the times as first recorded.
 */
export async function fixEntryTimes(formData: FormData): Promise<Result> {
  const guard = await requireManager("hours.fixEntryTimes", "Only owners and managers can change clock times.");
  if (!guard.ok) return { ok: false, error: guard.error };

  const entryId = String(formData.get("entryId") ?? "");
  const clockIn = parseBangkok(String(formData.get("clockIn") ?? ""));
  const clockOutRaw = String(formData.get("clockOut") ?? "").trim();
  const clockOut = clockOutRaw ? parseBangkok(clockOutRaw) : null;
  const note = String(formData.get("note") ?? "").trim().slice(0, 300);

  if (!entryId) return { ok: false, error: "Missing shift." };
  if (!clockIn) return { ok: false, error: "Enter the clock-in date and time." };
  if (clockOutRaw && !clockOut) return { ok: false, error: "Enter a valid clock-out date and time." };
  if (!note) return { ok: false, error: "Add a short reason, e.g. \"forgot to clock out, left 22:00\"." };

  const now = Date.now();
  if (clockIn.getTime() > now) return { ok: false, error: "Clock-in can't be in the future." };
  if (clockOut) {
    if (clockOut.getTime() > now) return { ok: false, error: "Clock-out can't be in the future." };
    if (clockOut <= clockIn) return { ok: false, error: "Clock-out must be after clock-in." };
    if (clockOut.getTime() - clockIn.getTime() > MAX_SHIFT_HOURS * 3600000) {
      return { ok: false, error: `That's a shift of more than ${MAX_SHIFT_HOURS} hours. Check the dates.` };
    }
  }

  const admin = createAdminClient();
  const { data: entry } = await admin
    .from("time_entries")
    .select("id, employee_id, clock_in, clock_out, original_clock_in, original_clock_out")
    .eq("id", entryId)
    .eq("org_id", guard.orgId)
    .maybeSingle();
  if (!entry) return { ok: false, error: "Could not find that shift. Has migration 0057 been run?" };
  if (entry.clock_out && !clockOut) {
    return { ok: false, error: "This shift already has a clock-out. Enter the clock-out time." };
  }

  // Mustn't overlap the same person's other shifts.
  const { data: others } = await admin
    .from("time_entries")
    .select("id, clock_in, clock_out")
    .eq("employee_id", entry.employee_id)
    .neq("id", entryId)
    .gte("clock_in", new Date(clockIn.getTime() - 2 * 86400000).toISOString())
    .lte("clock_in", new Date((clockOut ?? new Date(now)).getTime() + 2 * 86400000).toISOString());
  const end = (clockOut ?? new Date(now)).getTime();
  const clash = (others ?? []).find((o) => {
    const os = new Date(o.clock_in as string).getTime();
    const oe = o.clock_out ? new Date(o.clock_out as string).getTime() : now;
    return os < end && oe > clockIn.getTime();
  });
  if (clash) return { ok: false, error: "Those times overlap another shift of theirs." };

  const { data: me } = await admin.from("app_users").select("full_name").eq("id", guard.userId).maybeSingle();

  const { error } = await admin
    .from("time_entries")
    .update({
      clock_in: clockIn.toISOString(),
      clock_out: clockOut ? clockOut.toISOString() : null,
      edited_at: new Date().toISOString(),
      edited_by: guard.userId,
      edited_by_name: (me?.full_name as string | undefined) ?? "Manager",
      edit_note: note,
      // The staff member's own times, kept from the first fix only.
      original_clock_in: entry.original_clock_in ?? entry.clock_in,
      original_clock_out: entry.original_clock_in ? entry.original_clock_out : entry.clock_out,
    })
    .eq("id", entryId)
    .eq("org_id", guard.orgId);
  if (error) {
    if (error.code === "PGRST204" || error.code === "42703") {
      return { ok: false, error: "Run migration 0057_time_entry_fixes.sql in Supabase first." };
    }
    return { ok: false, error: error.message };
  }

  revalidatePath("/hours");
  revalidatePath("/team");
  revalidatePath("/clock");
  revalidatePath("/reports");
  return { ok: true };
}
