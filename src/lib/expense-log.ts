import { createAdminClient } from "@/lib/supabase/admin";

export * from "@/lib/expense-categories";
import type { ExpenseLogCategory } from "@/lib/expense-categories";

export const RECEIPT_BUCKET = "expense-receipts";
/** Receipt photos are deleted from the app after this many days (they live in LINE). */
export const RECEIPT_KEEP_DAYS = 60;

/**
 * Re-total the given days for one branch into the `expenses` table (one
 * row per day per category, source 'log'), so the dashboard and monthly
 * report see the logged expenses. A category with nothing left that day is
 * removed (only rows this log wrote).
 *
 * Shared management expenses (no branch) are split evenly between the
 * org's shops, so each shop's total includes its share.
 */
export async function rollupExpenseDays(orgId: string, branchId: string, dates: Iterable<string>) {
  const days = Array.from(new Set(dates)).filter(Boolean);
  if (days.length === 0) return;
  const admin = createAdminClient();

  const [{ data: entries }, { count: branchCount }] = await Promise.all([
    admin
      .from("expense_entries")
      .select("branch_id, expense_date, category, amount, description")
      .eq("org_id", orgId)
      .or(`branch_id.eq.${branchId},branch_id.is.null`)
      .in("expense_date", days),
    admin.from("branches").select("id", { count: "exact", head: true }).eq("org_id", orgId),
  ]);
  const shareOfShared = 1 / Math.max(1, branchCount ?? 1);

  const totals = new Map<string, { amount: number; notes: string[] }>();
  type Row = { branch_id: string | null; expense_date: string; category: string; amount: number; description: string | null };
  for (const e of (entries ?? []) as Row[]) {
    const key = `${e.expense_date}|${e.category}`;
    const t = totals.get(key) ?? { amount: 0, notes: [] };
    const shared = e.branch_id === null;
    t.amount += Number(e.amount) * (shared ? shareOfShared : 1);
    if (e.description) t.notes.push(shared ? `${e.description} (shared)` : e.description);
    totals.set(key, t);
  }

  const upserts = Array.from(totals.entries()).map(([key, t]) => {
    const [expense_date, category] = key.split("|");
    return {
      org_id: orgId,
      branch_id: branchId,
      expense_date,
      category,
      amount: Math.round(t.amount * 100) / 100,
      description: t.notes.join("; ").slice(0, 1000) || null,
      source: "log",
    };
  });
  if (upserts.length > 0) {
    await admin.from("expenses").upsert(upserts, { onConflict: "branch_id,expense_date,category" });
  }

  // Days/categories that no longer have any logged expense.
  const { data: existing } = await admin
    .from("expenses")
    .select("id, expense_date, category")
    .eq("org_id", orgId)
    .eq("branch_id", branchId)
    .eq("source", "log")
    .in("expense_date", days);
  const stale = ((existing ?? []) as { id: string; expense_date: string; category: string }[])
    .filter((r) => !totals.has(`${r.expense_date}|${r.category}`))
    .map((r) => r.id);
  if (stale.length > 0) await admin.from("expenses").delete().in("id", stale);
}

/** Re-total the given days for every shop in the org (after a Shared expense changes). */
export async function rollupExpenseDaysAllBranches(orgId: string, dates: Iterable<string>) {
  const days = Array.from(new Set(dates));
  const { data: branches } = await createAdminClient().from("branches").select("id").eq("org_id", orgId);
  for (const b of branches ?? []) await rollupExpenseDays(orgId, b.id as string, days);
}

/**
 * Delete staff receipt photos older than RECEIPT_KEEP_DAYS; the expense rows
 * stay. Management receipts are kept: they're the proof for the expenses
 * account at month end and aren't shared to LINE.
 */
export async function cleanupExpenseReceipts(): Promise<{ removed: number }> {
  const admin = createAdminClient();
  const cutoff = new Date(Date.now() - RECEIPT_KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString();
  let removed = 0;
  for (;;) {
    const { data, error } = await admin
      .from("expense_entries")
      .select("id, receipt_path")
      .not("receipt_path", "is", null)
      .is("logged_by_user", null)
      .lt("created_at", cutoff)
      .limit(500);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    await admin.storage.from(RECEIPT_BUCKET).remove(data.map((r) => r.receipt_path as string));
    const { error: upError } = await admin
      .from("expense_entries")
      .update({ receipt_path: null })
      .in("id", data.map((r) => r.id as string));
    if (upError) throw new Error(upError.message);
    removed += data.length;
    if (data.length < 500) break;
  }
  return { removed };
}
