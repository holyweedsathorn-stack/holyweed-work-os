"use server";

import { revalidatePath } from "next/cache";
import { requireEmployee } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkingBranch } from "@/lib/working-branch";
import { addDays, bangkokToday } from "@/lib/types";
import {
  EXPENSE_CATEGORIES,
  RECEIPT_BUCKET,
  businessLabel,
  parseBusiness,
  expenseCategoryLabel,
  rollupExpenseDays,
  type ExpenseLogCategory,
} from "@/lib/expense-log";

export type LogExpenseResult = { ok: true; shareText: string } | { ok: false; error: string };

/**
 * Staff log one expense on their shift: what it was, how much, which
 * category, and a photo of the receipt. It lands in the expense log, goes
 * onto the branch's Google Sheet on the next sync, and the daily totals
 * feed the dashboard. Returns the report staff share to the LINE group.
 */
export async function logExpense(formData: FormData): Promise<LogExpenseResult> {
  const guard = await requireEmployee("clock.logExpense");
  if (!guard.ok) return { ok: false, error: guard.error };

  const category = String(formData.get("category") || "") as ExpenseLogCategory;
  if (!EXPENSE_CATEGORIES.some((c) => c.id === category)) return { ok: false, error: "Choose a category." };

  const amount = Number(String(formData.get("amount") || "").replace(/[,\s฿]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Enter the amount in baht." };
  if (amount > 1_000_000) return { ok: false, error: "That amount looks too big — check it." };

  const description = String(formData.get("description") || "").trim().slice(0, 300);
  if (!description) return { ok: false, error: "Write what it was for." };

  // Today, or a day or two back for a receipt logged late.
  const today = bangkokToday();
  const dateRaw = String(formData.get("expense_date") || "").trim() || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateRaw) || dateRaw > today || dateRaw < addDays(today, -7)) {
    return { ok: false, error: "The date must be within the last 7 days." };
  }

  const receipt = formData.get("receipt");
  if (!(receipt instanceof File) || receipt.size === 0) return { ok: false, error: "Take a photo of the receipt." };
  if (!receipt.type.startsWith("image/")) return { ok: false, error: "The receipt must be a photo." };
  if (receipt.size > 10 * 1024 * 1024) return { ok: false, error: "That photo is too big (10MB max)." };

  const admin = createAdminClient();
  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);
  const { data: branch } = await admin.from("branches").select("name, slug").eq("id", branchId).maybeSingle();
  if (!branch) return { ok: false, error: "Couldn't work out which shop you're at." };
  const business = parseBusiness(formData.get("business"), branch.slug as string);
  if (!business) return { ok: false, error: "Choose which business it was for." };
  const id = crypto.randomUUID();
  const receiptPath = `${guard.orgId}/${branchId}/${dateRaw}/${id}.jpg`;

  const { error: upError } = await admin.storage
    .from(RECEIPT_BUCKET)
    .upload(receiptPath, receipt, { contentType: receipt.type || "image/jpeg" });
  if (upError) return { ok: false, error: upError.message };

  const { error } = await admin.from("expense_entries").insert({
    id,
    org_id: guard.orgId,
    branch_id: branchId,
    expense_date: dateRaw,
    category,
    amount: Math.round(amount * 100) / 100,
    description,
    receipt_path: receiptPath,
    logged_by: guard.employeeId,
    logged_by_name: guard.fullName,
    source: "app",
    business,
  });
  if (error) {
    await admin.storage.from(RECEIPT_BUCKET).remove([receiptPath]);
    return { ok: false, error: error.message };
  }

  await rollupExpenseDays(guard.orgId, branchId, [dateRaw]);

  const when = new Date().toLocaleString("en-GB", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const shareText = [
    "💸 Expense",
    `${businessLabel(business, branch.name as string)} · ${when}${dateRaw !== today ? ` (for ${dateRaw})` : ""}`,
    `${expenseCategoryLabel(category)} · ฿${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}`,
    description,
    `By ${guard.fullName}`,
  ].join("\n");

  revalidatePath("/clock");
  revalidatePath("/dashboard");
  return { ok: true, shareText };
}

export type RecentExpense = {
  id: string;
  date: string;
  category: string;
  amount: number;
  description: string | null;
  byName: string;
  source: "app" | "sheet";
  onSheet: boolean;
  /** Which business it was for: shop, hostel or bistro (empty on older rows). */
  business: string | null;
};

/** The last 7 days of expenses at the branch you're working at, newest first. */
export async function listRecentExpenses(): Promise<{ branchName: string; branchSlug: string; items: RecentExpense[] } | { error: string }> {
  const guard = await requireEmployee("clock.listExpenses", { silent: true });
  if (!guard.ok) return { error: guard.error };

  const admin = createAdminClient();
  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);
  const [{ data, error }, { data: branch }] = await Promise.all([
    admin
      .from("expense_entries")
      .select("id, expense_date, category, amount, description, logged_by_name, source, sheet_synced_at, created_at, business")
      .eq("org_id", guard.orgId)
      .eq("branch_id", branchId)
      .gte("expense_date", addDays(bangkokToday(), -7))
      .order("expense_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(50),
    admin.from("branches").select("name, slug").eq("id", branchId).maybeSingle(),
  ]);
  if (error) return { error: error.message };

  return {
    branchName: (branch?.name as string) ?? "",
    branchSlug: (branch?.slug as string) ?? "",
    items: (data ?? []).map((r: any) => ({
      id: r.id as string,
      date: r.expense_date as string,
      category: r.category as string,
      amount: Number(r.amount),
      description: (r.description as string) ?? null,
      byName: r.logged_by_name as string,
      source: r.source as "app" | "sheet",
      onSheet: !!r.sheet_synced_at,
      business: (r.business as string) ?? null,
    })),
  };
}
