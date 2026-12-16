"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireManager } from "@/lib/guard";
import { notify, notifyMaintenanceTeam } from "@/lib/notify";
import { applyShiftSwap } from "@/lib/shift-swap";

export type Result = { ok: true } | { ok: false; error: string };

const DENY_MSG = "Only owners and managers can decide requests.";

/**
 * Approve or deny a pending request.
 *
 * Deciding mostly does NOT execute anything: an approved expense turns green,
 * it does not post a row into `expenses`. The exception is a shift swap that
 * names shifts from the schedule: approving it moves those shifts on the
 * schedule first, and if the schedule can't take it the request stays
 * pending with the reason.
 */
export async function decideApproval(
  approvalId: string,
  decision: "approved" | "denied",
  note: string
): Promise<Result> {
  const guard = await requireManager("approvals.decideApproval", DENY_MSG);
  if (!guard.ok) return { ok: false, error: guard.error };

  if (decision !== "approved" && decision !== "denied") {
    return { ok: false, error: "That isn't a decision." };
  }

  const reason = note.trim().slice(0, 500);
  if (decision === "denied" && !reason) {
    return { ok: false, error: "Please say why, so they know what to do next." };
  }

  const admin = createAdminClient();

  // A shift swap: move the shifts on the schedule before marking it approved.
  let undoSwap: (() => Promise<void>) | null = null;
  let swapPeople: { requester: string; colleague: string } | null = null;
  if (decision === "approved") {
    const { data: req } = await admin
      .from("approvals")
      .select("kind, status, requested_by, swap_shift_id, swap_with_employee_id, swap_other_shift_id")
      .eq("id", approvalId)
      .eq("org_id", guard.orgId)
      .maybeSingle();
    if (req && req.status === "pending" && req.kind === "shift_swap" && req.swap_shift_id && req.swap_with_employee_id) {
      const applied = await applyShiftSwap({
        orgId: guard.orgId,
        requesterId: req.requested_by as string,
        shiftId: req.swap_shift_id as string,
        withEmployeeId: req.swap_with_employee_id as string,
        otherShiftId: (req.swap_other_shift_id as string | null) ?? null,
      });
      if (!applied.ok) return { ok: false, error: `Couldn't update the schedule: ${applied.error}` };
      undoSwap = applied.undo;
      swapPeople = { requester: req.requested_by as string, colleague: req.swap_with_employee_id as string };
    }
  }

  // Scoped to the caller's org AND to status = 'pending', so a stale tab can't
  // overwrite a decision someone already made.
  const { data, error } = await admin
    .from("approvals")
    .update({
      status: decision,
      decided_by: guard.userId,
      decided_at: new Date().toISOString(),
      decision_note: reason || null,
      ...(undoSwap ? { swap_applied_at: new Date().toISOString() } : {}),
    })
    .eq("id", approvalId)
    .eq("org_id", guard.orgId)
    .eq("status", "pending")
    .select("id, kind, title");

  if (error || !data || data.length === 0) {
    if (undoSwap) await undoSwap(); // put the schedule back
    if (error) return { ok: false, error: error.message };
    return { ok: false, error: "That request was already decided. Refresh to see it." };
  }

  // Maintenance requests don't go anywhere on their own when approved (see
  // the comment above) — this is the one exception: approving it is the
  // signal to actually push the job to Sithu & Naing Ye.
  const decided = data[0];
  if (decision === "approved" && decided.kind === "maintenance") {
    void notifyMaintenanceTeam({
      orgId: guard.orgId,
      title: "Maintenance approved",
      body: decided.title as string,
      link: "/clock",
    });
  }

  // Tell both people their schedule changed.
  if (swapPeople) {
    const { data: users } = await admin
      .from("app_users")
      .select("id, employee_id")
      .eq("org_id", guard.orgId)
      .in("employee_id", [swapPeople.requester, swapPeople.colleague]);
    for (const u of users ?? []) {
      void notify({
        orgId: guard.orgId,
        recipientAppUserId: u.id as string,
        kind: "approval_decided",
        title: "Shift swap approved — schedule updated",
        body: decided.title as string,
        link: "/clock?tab=schedule",
      });
    }
    revalidatePath("/schedule");
  }

  revalidatePath("/approvals");
  revalidatePath("/clock");
  return { ok: true };
}
