"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/guard";
import { getAuthContext } from "@/lib/auth-context";
import { createAdminClient } from "@/lib/supabase/admin";

type Result = { ok: true } | { ok: false; error: string };

/** Set (or with an empty amount, remove) a shop's sales target for a month. */
export async function saveSalesTarget(input: { branchId: string; month: string; amount: string }): Promise<Result> {
  const guard = await requireManager("shop.saveSalesTarget");
  if (!guard.ok) return guard;
  if (!/^\d{4}-\d{2}-01$/.test(input.month)) return { ok: false, error: "Pick a month." };

  const admin = createAdminClient();
  const { data: branch } = await admin.from("branches").select("id").eq("id", input.branchId).eq("org_id", guard.orgId).maybeSingle();
  if (!branch) return { ok: false, error: "That shop isn't in your organisation." };

  const raw = input.amount.replace(/[,\s฿]/g, "");
  if (!raw) {
    const { error } = await admin.from("sales_targets").delete().eq("branch_id", input.branchId).eq("month", input.month);
    if (error) return { ok: false, error: error.message };
  } else {
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Enter the target in baht, e.g. 300000." };
    const { me } = await getAuthContext();
    const { error } = await admin.from("sales_targets").upsert(
      {
        org_id: guard.orgId,
        branch_id: input.branchId,
        month: input.month,
        amount,
        updated_by_name: me?.full_name ?? "Manager",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "branch_id,month" }
    );
    if (error) {
      if (error.message.includes("does not exist")) return { ok: false, error: "Run migration 0065_sales_targets.sql in Supabase first." };
      return { ok: false, error: error.message };
    }
  }
  revalidatePath("/shop");
  revalidatePath("/");
  revalidatePath("/clock");
  return { ok: true };
}
