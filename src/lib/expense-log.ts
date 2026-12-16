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
 */
export async function rollupExpenseDays(orgId: string, branchId: string, dates: Iterable<string>) {
  const days = Array.from(new Set(dates)).filter(Boolean);
  if (days.length === 0) return;
  const admin = createAdminClient();

  const { data: entries } = await admin
    .from("expense_entries")
    .select("expense_date, category, amount, description")
    .eq("org_id", orgId)
    .eq("branch_id", branchId)
    .in("expense_date", days);

  const totals = new Map<string, { amount: number; notes: string[] }>();
  for (const e of (entries ?? []) as { expense_date: string; category: string; amount: number; description: string | null }[]) {
    const key = `${e.expense_date}|${e.category}`;
    const t = totals.get(key) ?? { amount: 0, notes: [] };
    t.amount += Number(e.amount);
    if (e.description) t.notes.push(e.description);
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

/** Delete receipt photos older than RECEIPT_KEEP_DAYS; the expense rows stay. */
export async function cleanupExpenseReceipts(): Promise<{ removed: number }> {
  const admin = createAdminClient();
  const cutoff = new Date(Date.now() - RECEIPT_KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString();
  let removed = 0;
  for (;;) {
    const { data, error } = await admin
      .from("expense_entries")
      .select("id, receipt_path")
      .not("receipt_path", "is", null)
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
