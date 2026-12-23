"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays, bangkokToday } from "@/lib/types";
import {
  EXPENSE_CATEGORIES,
  RECEIPT_BUCKET,
  rollupExpenseDays,
  rollupExpenseDaysAllBranches,
  type ExpenseLogCategory,
  parseBusiness,
  type ExpenseBusiness,
} from "@/lib/expense-log";
import { PAID_FROM, MANAGEMENT_MAX_DAYS_BACK, type PaidFrom } from "@/lib/management-expenses";

export type ExpenseActionResult = { ok: true } | { ok: false; error: string };

async function rollup(orgId: string, branchId: string | null, date: string) {
  if (branchId) await rollupExpenseDays(orgId, branchId, [date]);
  else await rollupExpenseDaysAllBranches(orgId, [date]);
}

/**
 * Management (owners and managers) log an expense they paid: amount, what
 * it was, category, which shop (or Shared), how it was paid, and a receipt
 * photo or PDF. Goes into expense_entries alongside the staff log, rolls up
 * into the dashboard and monthly report, and stays off the shops' Google
 * Sheets.
 */
export async function logManagementExpense(formData: FormData): Promise<ExpenseActionResult> {
  const guard = await requireManager("expenses.logManagement");
  if (!guard.ok) return { ok: false, error: guard.error };

  const category = String(formData.get("category") || "") as ExpenseLogCategory;
  if (!EXPENSE_CATEGORIES.some((c) => c.id === category)) return { ok: false, error: "Choose a category." };

  const amount = Number(String(formData.get("amount") || "").replace(/[,\s฿]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Enter the amount in baht." };
  if (amount > 10_000_000) return { ok: false, error: "That amount looks too big — check it." };

  const description = String(formData.get("description") || "").trim().slice(0, 300);
  if (!description) return { ok: false, error: "Write what it was for." };

  const paidFrom = String(formData.get("paid_from") || "") as PaidFrom;
  if (!PAID_FROM.some((p) => p.id === paidFrom)) return { ok: false, error: "Choose how it was paid." };

  const today = bangkokToday();
  const date = String(formData.get("expense_date") || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today || date < addDays(today, -MANAGEMENT_MAX_DAYS_BACK)) {
    return { ok: false, error: `The date must be within the last ${MANAGEMENT_MAX_DAYS_BACK} days.` };
  }

  const admin = createAdminClient();
  // "branchId|business" (shop, hostel or bistro), or "shared".
  const [branchRaw, businessRaw] = String(formData.get("branch") || "").split("|");
  let branchId: string | null = null;
  let business: ExpenseBusiness | null = null;
  if (branchRaw !== "shared") {
    const { data: branch } = await admin
      .from("branches")
      .select("id, slug")
      .eq("id", branchRaw)
      .eq("org_id", guard.orgId)
      .maybeSingle();
    if (!branch) return { ok: false, error: "Choose which business it was for, or Shared." };
    branchId = branch.id as string;
    business = parseBusiness(businessRaw, branch.slug as string);
    if (!business) return { ok: false, error: "Choose which business it was for, or Shared." };
  }

  const receipt = formData.get("receipt");
  if (!(receipt instanceof File) || receipt.size === 0) return { ok: false, error: "Add a photo or PDF of the receipt." };
  const isPdf = receipt.type === "application/pdf";
  if (!receipt.type.startsWith("image/") && !isPdf) return { ok: false, error: "The receipt must be a photo or a PDF." };
  if (receipt.size > 10 * 1024 * 1024) return { ok: false, error: "That file is too big (10MB max)." };

  const { data: me } = await admin.from("app_users").select("full_name").eq("id", guard.userId).maybeSingle();

  const id = crypto.randomUUID();
  const receiptPath = `${guard.orgId}/management/${date}/${id}.${isPdf ? "pdf" : "jpg"}`;
  const { error: upError } = await admin.storage
    .from(RECEIPT_BUCKET)
    .upload(receiptPath, receipt, { contentType: receipt.type || "image/jpeg" });
  if (upError) return { ok: false, error: upError.message };

  const { error } = await admin.from("expense_entries").insert({
    id,
    org_id: guard.orgId,
    branch_id: branchId,
    expense_date: date,
    category,
    amount: Math.round(amount * 100) / 100,
    description,
    receipt_path: receiptPath,
    logged_by_user: guard.userId,
    logged_by_name: (me?.full_name as string) || "Management",
    paid_from: paidFrom,
    source: "app",
    business,
  });
  if (error) {
    await admin.storage.from(RECEIPT_BUCKET).remove([receiptPath]);
    return { ok: false, error: error.message };
  }

  await rollup(guard.orgId, branchId, date);
  revalidatePath("/expenses");
  revalidatePath("/dashboard");
  revalidatePath("/report");
  return { ok: true };
}

/** Delete a management expense logged by mistake (staff ones are fixed on the sheet). */
export async function deleteManagementExpense(id: string): Promise<ExpenseActionResult> {
  const guard = await requireManager("expenses.deleteManagement");
  if (!guard.ok) return { ok: false, error: guard.error };

  const admin = createAdminClient();
  const { data: row } = await admin
    .from("expense_entries")
    .select("id, branch_id, expense_date, receipt_path, logged_by_user")
    .eq("id", id)
    .eq("org_id", guard.orgId)
    .maybeSingle();
  if (!row) return { ok: false, error: "That expense is already gone." };
  if (!row.logged_by_user) {
    return { ok: false, error: "Staff expenses are changed on the shop's Google Sheet, not here." };
  }

  const { error } = await admin.from("expense_entries").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  if (row.receipt_path) await admin.storage.from(RECEIPT_BUCKET).remove([row.receipt_path as string]);

  await rollup(guard.orgId, (row.branch_id as string | null) ?? null, row.expense_date as string);
  revalidatePath("/expenses");
  revalidatePath("/dashboard");
  revalidatePath("/report");
  return { ok: true };
}
