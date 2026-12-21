"use server";

import { requireEmployee } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkingBranch } from "@/lib/working-branch";
import { bangkokToday } from "@/lib/types";
import { loadScoreboard, type ShopScore } from "@/lib/sales-targets";

/** The staff member's shop against its monthly target, or null when there's none to show. */
export async function getMyShopScore(): Promise<ShopScore | null> {
  const guard = await requireEmployee("clock.viewSalesTarget", { silent: true });
  if (!guard.ok) return null;
  const admin = createAdminClient();
  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);
  const { data: branch } = await admin.from("branches").select("id, name").eq("id", branchId).maybeSingle();
  if (!branch) return null;
  try {
    const [score] = await loadScoreboard(admin, guard.orgId, [branch as { id: string; name: string }], bangkokToday());
    return score && score.target != null ? score : null;
  } catch {
    return null;
  }
}
