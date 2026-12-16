"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { requireEmployee } from "@/lib/guard";
import { addDays, bangkokToday } from "@/lib/types";
import { SWAP_DAYS_AHEAD, shiftLabeler, type ShiftRow } from "@/lib/shift-swap";

export type SwapShift = { id: string; label: string };
export type SwapOptions =
  | {
      ok: true;
      mine: SwapShift[];
      colleagues: { id: string; name: string; shifts: SwapShift[] }[];
    }
  | { ok: false; error: string };

/** For the swap form: my upcoming shifts, and everyone else's, from the schedule. */
export async function loadSwapOptions(): Promise<SwapOptions> {
  const guard = await requireEmployee("clock.loadSwapOptions");
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const today = bangkokToday();
  const [{ data: shifts, error }, { data: people }, label] = await Promise.all([
    admin
      .from("shifts")
      .select("id, employee_id, branch_id, shift_date, shift_type")
      .eq("org_id", guard.orgId)
      .gte("shift_date", today)
      .lte("shift_date", addDays(today, SWAP_DAYS_AHEAD))
      .order("shift_date")
      .order("shift_type"),
    admin.from("employees").select("id, full_name").eq("org_id", guard.orgId).order("full_name"),
    shiftLabeler(guard.orgId),
  ]);
  if (error) return { ok: false, error: error.message };

  const rows = (shifts ?? []) as ShiftRow[];
  const order = { open: 0, mid: 1, close: 2 } as const;
  rows.sort((a, b) => a.shift_date.localeCompare(b.shift_date) || order[a.shift_type] - order[b.shift_type]);
  const shape = (s: ShiftRow) => ({ id: s.id, label: label(s) });
  return {
    ok: true,
    mine: rows.filter((s) => s.employee_id === guard.employeeId).map(shape),
    colleagues: (people ?? [])
      .filter((p: any) => p.id !== guard.employeeId)
      .map((p: any) => ({
        id: p.id as string,
        name: p.full_name as string,
        shifts: rows.filter((s) => s.employee_id === p.id).map(shape),
      })),
  };
}
