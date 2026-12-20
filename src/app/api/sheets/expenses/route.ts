import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  RECEIPT_BUCKET,
  expenseCategoryLabel,
  parseExpenseCategory,
  rollupExpenseDays,
  type ExpenseLogCategory,
} from "@/lib/expense-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Two-way sync with a branch's Google Sheet, called every few minutes by
 * the Apps Script on that sheet (scripts/expenses-sheet-sync.gs).
 *
 * The script sends every row of its "Expenses log" tab (each with an ID
 * the script gives it). This endpoint:
 *   1. adds rows typed into the sheet, and applies edits made there
 *      (the sheet is where expenses get corrected);
 *   2. deletes expenses that were on the sheet before and have been
 *      deleted from it;
 *   3. answers with the expenses logged in the app that aren't on the
 *      sheet yet, for the script to append.
 * Then re-totals the affected days for the dashboard.
 *
 * Auth: "Authorization: Bearer <EXPENSE_SHEET_SECRET>" (Vercel env var).
 */
type SheetRow = {
  id?: string;
  date?: string;
  category?: string;
  amount?: number | string;
  description?: string;
  loggedBy?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  const secret = process.env.EXPENSE_SHEET_SECRET;
  if (!secret) return NextResponse.json({ ok: false, error: "EXPENSE_SHEET_SECRET is not set on the server." }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  let body: { branch?: string; rows?: SheetRow[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Body must be JSON." }, { status: 400 });
  }

  const admin = createAdminClient();
  const slug = String(body.branch || "").trim().toLowerCase();
  const { data: branches } = await admin.from("branches").select("id, org_id, name, slug").eq("slug", slug);
  if (!branches || branches.length !== 1) {
    return NextResponse.json({ ok: false, error: `Unknown branch "${slug}". Use sathorn or sukhumvit.` }, { status: 400 });
  }
  const branch = branches[0] as { id: string; org_id: string; name: string };
  const rows = Array.isArray(body.rows) ? body.rows : [];

  // Read the sheet rows.
  const warnings: string[] = [];
  const sheetIds = new Set<string>();
  const parsed: {
    id: string;
    expense_date: string;
    category: ExpenseLogCategory;
    amount: number;
    description: string | null;
    loggedBy: string;
  }[] = [];
  rows.forEach((r, i) => {
    const line = i + 2; // row 1 is the header
    const id = String(r.id || "").trim();
    if (!UUID.test(id)) {
      warnings.push(`Row ${line}: missing ID — skipped`);
      return;
    }
    sheetIds.add(id.toLowerCase());
    const date = String(r.date || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      warnings.push(`Row ${line}: date "${date}" isn't a date — skipped`);
      return;
    }
    const amount = Number(String(r.amount ?? "").replace(/[,\s฿]/g, ""));
    if (!Number.isFinite(amount) || amount <= 0) {
      warnings.push(`Row ${line}: amount "${r.amount}" isn't a positive number — skipped`);
      return;
    }
    parsed.push({
      id: id.toLowerCase(),
      expense_date: date,
      category: parseExpenseCategory(r.category),
      amount: Math.round(amount * 100) / 100,
      description: String(r.description || "").trim().slice(0, 300) || null,
      loggedBy: String(r.loggedBy || "").trim().slice(0, 120) || "Sheet",
    });
  });

  // Everything staff have logged for this branch.
  const { data: existingRows, error: loadError } = await admin
    .from("expense_entries")
    .select("id, expense_date, category, amount, description, logged_by_name, receipt_path, source, sheet_synced_at")
    .eq("org_id", branch.org_id)
    .eq("branch_id", branch.id)
    // Management expenses stay off the shops' sheets.
    .is("logged_by_user", null);
  if (loadError) return NextResponse.json({ ok: false, error: loadError.message }, { status: 500 });
  const existing = new Map((existingRows ?? []).map((e: any) => [String(e.id).toLowerCase(), e]));

  const touchedDays = new Set<string>();
  const now = new Date().toISOString();
  let added = 0;
  let updated = 0;

  // 1. New rows from the sheet, and edits.
  const inserts = parsed
    .filter((p) => !existing.has(p.id))
    .map((p) => {
      touchedDays.add(p.expense_date);
      return {
        id: p.id,
        org_id: branch.org_id,
        branch_id: branch.id,
        expense_date: p.expense_date,
        category: p.category,
        amount: p.amount,
        description: p.description,
        logged_by_name: p.loggedBy,
        source: "sheet",
        sheet_synced_at: now,
      };
    });
  if (inserts.length > 0) {
    const { error } = await admin.from("expense_entries").insert(inserts);
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    added = inserts.length;
  }

  for (const p of parsed) {
    const e: any = existing.get(p.id);
    if (!e) continue;
    const changed =
      e.expense_date !== p.expense_date ||
      e.category !== p.category ||
      Number(e.amount) !== p.amount ||
      (e.description ?? null) !== p.description;
    if (!changed && e.sheet_synced_at) continue;
    const { error } = await admin
      .from("expense_entries")
      .update({
        expense_date: p.expense_date,
        category: p.category,
        amount: p.amount,
        description: p.description,
        sheet_synced_at: e.sheet_synced_at ?? now,
        ...(changed ? { updated_at: now } : {}),
      })
      .eq("id", e.id);
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    if (changed) {
      updated += 1;
      touchedDays.add(e.expense_date);
      touchedDays.add(p.expense_date);
    }
  }

  // 2. Deleted from the sheet: rows that were on it before and aren't now.
  // If the sheet sent nothing at all (tab renamed or emptied by mistake),
  // delete nothing.
  const gone = (existingRows ?? []).filter(
    (e: any) => e.sheet_synced_at && !sheetIds.has(String(e.id).toLowerCase())
  ) as any[];
  let deleted = 0;
  if (gone.length > 0 && sheetIds.size === 0) {
    warnings.push(`The sheet sent no rows, so ${gone.length} expense(s) were NOT deleted. Check the "Expenses log" tab.`);
  } else if (gone.length > 0) {
    const { error } = await admin.from("expense_entries").delete().in("id", gone.map((e) => e.id));
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    const receipts = gone.map((e) => e.receipt_path).filter(Boolean);
    if (receipts.length > 0) await admin.storage.from(RECEIPT_BUCKET).remove(receipts);
    for (const e of gone) touchedDays.add(e.expense_date);
    deleted = gone.length;
  }

  // 3. Logged in the app, not on the sheet yet: the script appends these.
  // They're marked as on the sheet when the next sync sees their ID there.
  const append = (existingRows ?? [])
    .filter((e: any) => !e.sheet_synced_at && !sheetIds.has(String(e.id).toLowerCase()))
    .sort((a: any, b: any) => String(a.expense_date).localeCompare(String(b.expense_date)))
    .map((e: any) => ({
      id: e.id as string,
      date: e.expense_date as string,
      category: expenseCategoryLabel(e.category),
      amount: Number(e.amount),
      description: (e.description as string) ?? "",
      loggedBy: e.logged_by_name as string,
    }));

  await rollupExpenseDays(branch.org_id, branch.id, touchedDays);

  return NextResponse.json({ ok: true, branch: branch.name, added, updated, deleted, append, warnings });
}
