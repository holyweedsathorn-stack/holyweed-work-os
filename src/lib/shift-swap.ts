import { createAdminClient } from "@/lib/supabase/admin";
import { SHIFT_NAME, typeFor, type ShiftCode, type ShiftType } from "@/lib/shifts";
import { bangkokToday } from "@/lib/types";

/**
 * Shift swaps that move shifts on the schedule.
 *
 * A swap request names the requester's shift, a colleague, and optionally
 * one of the colleague's shifts:
 *   cover — the colleague takes my shift
 *   swap  — the colleague takes my shift and I take theirs
 * Approving the request applies it to `shifts` (see applyShiftSwap).
 */

/** How far ahead staff can pick shifts to swap. */
export const SWAP_DAYS_AHEAD = 45;

export type ShiftRow = {
  id: string;
  employee_id: string;
  branch_id: string;
  shift_date: string;
  shift_type: ShiftCode;
};

export async function shiftLabeler(orgId: string) {
  const admin = createAdminClient();
  const [{ data: types }, { data: branches }] = await Promise.all([
    admin.from("shift_types").select("*").eq("org_id", orgId),
    admin.from("branches").select("id, name").eq("org_id", orgId),
  ]);
  const nameOf = new Map((branches ?? []).map((b: any) => [b.id as string, b.name as string]));
  return (s: Pick<ShiftRow, "branch_id" | "shift_date" | "shift_type">) => {
    const type = typeFor((types ?? []) as ShiftType[], s.shift_type, s.branch_id);
    const day = new Date(`${s.shift_date}T00:00:00Z`).toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
    return `${day} · ${type?.label ?? SHIFT_NAME[s.shift_type]} · ${nameOf.get(s.branch_id) ?? ""}`;
  };
}

export type SwapCheck =
  | { ok: true; mine: ShiftRow; other: ShiftRow | null; colleagueName: string }
  | { ok: false; error: string };

/**
 * Check a swap still makes sense against the schedule as it is now: my shift
 * is still mine, the colleague's shift is still theirs, neither has passed.
 */
export async function checkSwap(input: {
  orgId: string;
  requesterId: string;
  shiftId: string;
  withEmployeeId: string;
  otherShiftId: string | null;
}): Promise<SwapCheck> {
  const admin = createAdminClient();
  const ids = [input.shiftId, input.otherShiftId].filter((x): x is string => !!x);
  const [{ data: rows }, { data: colleague }] = await Promise.all([
    admin.from("shifts").select("id, employee_id, branch_id, shift_date, shift_type").eq("org_id", input.orgId).in("id", ids),
    admin.from("employees").select("id, full_name").eq("org_id", input.orgId).eq("id", input.withEmployeeId).maybeSingle(),
  ]);
  if (!colleague) return { ok: false, error: "That colleague isn't on the team any more." };
  if (input.withEmployeeId === input.requesterId) return { ok: false, error: "Pick someone other than yourself." };

  const mine = (rows ?? []).find((r: any) => r.id === input.shiftId) as ShiftRow | undefined;
  if (!mine || mine.employee_id !== input.requesterId) {
    return { ok: false, error: "That shift isn't on the schedule under the requester any more — it was changed or removed." };
  }
  const today = bangkokToday();
  if (mine.shift_date < today) return { ok: false, error: "That shift has already passed." };

  let other: ShiftRow | null = null;
  if (input.otherShiftId) {
    other = ((rows ?? []).find((r: any) => r.id === input.otherShiftId) as ShiftRow | undefined) ?? null;
    if (!other || other.employee_id !== input.withEmployeeId) {
      return { ok: false, error: `That shift isn't on the schedule under ${colleague.full_name} any more — it was changed or removed.` };
    }
    if (other.shift_date < today) return { ok: false, error: `${colleague.full_name}'s shift has already passed.` };
  }
  return { ok: true, mine, other, colleagueName: colleague.full_name as string };
}

/**
 * Move the shifts on the schedule. Done before the request is marked
 * approved, so if the schedule can't take it the request stays pending.
 * Returns undo() so the caller can put the schedule back if marking the
 * request fails.
 */
export async function applyShiftSwap(input: {
  orgId: string;
  requesterId: string;
  shiftId: string;
  withEmployeeId: string;
  otherShiftId: string | null;
}): Promise<{ ok: true; undo: () => Promise<void> } | { ok: false; error: string }> {
  const check = await checkSwap(input);
  if (!check.ok) return check;
  const { mine, other, colleagueName } = check;
  const admin = createAdminClient();

  // Same slot (date + shift) at two branches: trading the people is the
  // same as trading the branches, and avoids the one-shift-per-slot rule
  // tripping halfway through.
  if (other && other.shift_date === mine.shift_date && other.shift_type === mine.shift_type) {
    if (other.branch_id === mine.branch_id) return { ok: false, error: "Those two shifts are the same — nothing to swap." };
    const a = await admin.from("shifts").update({ branch_id: other.branch_id }).eq("id", mine.id).eq("employee_id", mine.employee_id);
    if (a.error) return { ok: false, error: a.error.message };
    const b = await admin.from("shifts").update({ branch_id: mine.branch_id }).eq("id", other.id).eq("employee_id", other.employee_id);
    if (b.error) {
      await admin.from("shifts").update({ branch_id: mine.branch_id }).eq("id", mine.id);
      return { ok: false, error: b.error.message };
    }
    return {
      ok: true,
      undo: async () => {
        await admin.from("shifts").update({ branch_id: mine.branch_id }).eq("id", mine.id);
        await admin.from("shifts").update({ branch_id: other.branch_id }).eq("id", other.id);
      },
    };
  }

  const clash = (who: string) =>
    `${who} is already on the schedule for that shift. Fix the schedule first, or deny this request.`;

  const a = await admin
    .from("shifts")
    .update({ employee_id: input.withEmployeeId })
    .eq("id", mine.id)
    .eq("employee_id", input.requesterId);
  if (a.error) return { ok: false, error: a.error.code === "23505" ? clash(colleagueName) : a.error.message };

  if (other) {
    const b = await admin
      .from("shifts")
      .update({ employee_id: input.requesterId })
      .eq("id", other.id)
      .eq("employee_id", input.withEmployeeId);
    if (b.error) {
      await admin.from("shifts").update({ employee_id: input.requesterId }).eq("id", mine.id);
      return { ok: false, error: b.error.code === "23505" ? clash("The person who asked") : b.error.message };
    }
  }

  return {
    ok: true,
    undo: async () => {
      if (other) await admin.from("shifts").update({ employee_id: input.withEmployeeId }).eq("id", other.id);
      await admin.from("shifts").update({ employee_id: input.requesterId }).eq("id", mine.id);
    },
  };
}
