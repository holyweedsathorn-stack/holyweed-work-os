"use server";

import { revalidatePath } from "next/cache";
import { requireEmployee } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkingBranch } from "@/lib/working-branch";
import { addDays, bangkokToday, fmtTHB } from "@/lib/types";
import { notifyManagers } from "@/lib/notify";
import { SHOP_SALES_DAY_ROLLOVER_HOUR } from "@/lib/shop-sales";
import { MOVEMENT_KINDS, MOVEMENT_LABEL, STOCK_COUNT_EVERY_DAYS, loadCountResults, type MovementKind } from "@/lib/stock";

export type StockCountForm = {
  branchName: string;
  countDate: string;
  items: { id: string; name: string }[];
  lastCountedOn: string | null;
  due: boolean;
  /** Today's count is already in (staff can redo it). */
  doneToday: boolean;
  recentMoves: { id: string; item: string; kind: string; grams: number; on: string; by: string }[];
};

/** The day a count belongs to: after midnight but before the rollover hour it's still yesterday's closing. */
function countDate() {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  const today = bangkokToday();
  return hour < SHOP_SALES_DAY_ROLLOVER_HOUR ? addDays(today, -1) : today;
}

/** What the staff Stock tab needs: the strains to count (no expected numbers -- the count is blind). */
export async function getStockCountForm(): Promise<StockCountForm | { error: string }> {
  const guard = await requireEmployee("clock.stockForm", { silent: true });
  if (!guard.ok) return { error: guard.error };
  const admin = createAdminClient();
  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);
  const day = countDate();

  const [{ data: branch }, { data: items, error }, { data: last }, { data: moves }] = await Promise.all([
    admin.from("branches").select("name").eq("id", branchId).maybeSingle(),
    admin.from("stock_items").select("id, name, sort_order").eq("org_id", guard.orgId).eq("active", true).order("sort_order").order("name"),
    admin.from("stock_counts").select("counted_on").eq("branch_id", branchId).order("counted_on", { ascending: false }).limit(1),
    admin
      .from("stock_movements")
      .select("id, kind, grams, moved_on, recorded_by_name, stock_items(name)")
      .eq("branch_id", branchId)
      .gte("moved_on", addDays(day, -7))
      .order("created_at", { ascending: false })
      .limit(15),
  ]);
  if (error) return { error: error.message.includes("does not exist") ? "Stock counting isn't set up yet (run migration 0064)." : error.message };

  const lastCountedOn = (last?.[0]?.counted_on as string | undefined) ?? null;
  return {
    branchName: (branch?.name as string) ?? "",
    countDate: day,
    items: (items ?? []).map((i) => ({ id: i.id as string, name: i.name as string })),
    lastCountedOn,
    due: !lastCountedOn || lastCountedOn <= addDays(day, -STOCK_COUNT_EVERY_DAYS),
    doneToday: lastCountedOn === day,
    recentMoves: (moves ?? []).map((m: any) => ({
      id: m.id,
      item: m.stock_items?.name ?? "—",
      kind: MOVEMENT_LABEL[m.kind as MovementKind] ?? m.kind,
      grams: Number(m.grams),
      on: m.moved_on,
      by: m.recorded_by_name,
    })),
  };
}

const grams = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/[,\sg]/gi, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};

/**
 * Save the weekly count for the shop the person is working at. Every active
 * strain must have a number (0 if none left). Re-submitting the same day
 * replaces it. If grams are missing beyond tolerance, managers get a push.
 */
export async function submitStockCount(input: { lines: { itemId: string; grams: string }[]; note: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const guard = await requireEmployee("clock.stockCount");
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);
  const day = countDate();

  const { data: items } = await admin.from("stock_items").select("id, name").eq("org_id", guard.orgId).eq("active", true);
  const active = new Map((items ?? []).map((i) => [i.id as string, i.name as string]));
  if (active.size === 0) return { ok: false, error: "No strains set up to count yet. Ask a manager." };

  const given = new Map(input.lines.map((l) => [l.itemId, grams(l.grams)]));
  const rows: { stock_item_id: string; grams: number }[] = [];
  for (const [id, name] of active) {
    const g = given.get(id);
    if (g === null || g === undefined) return { ok: false, error: `Enter the grams for ${name} (0 if there's none).` };
    if (g > 100000) return { ok: false, error: `${name}: that number looks too big. Check it's in grams.` };
    rows.push({ stock_item_id: id, grams: g });
  }

  const { data: count, error } = await admin
    .from("stock_counts")
    .upsert(
      {
        org_id: guard.orgId,
        branch_id: branchId,
        counted_on: day,
        counted_by_name: guard.fullName,
        counted_by_employee_id: guard.employeeId,
        note: input.note.trim().slice(0, 500) || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "branch_id,counted_on" }
    )
    .select("id")
    .single();
  if (error || !count) return { ok: false, error: error?.message ?? "Couldn't save the count." };

  await admin.from("stock_count_lines").delete().eq("count_id", count.id);
  const { error: lineErr } = await admin.from("stock_count_lines").insert(rows.map((r) => ({ ...r, count_id: count.id })));
  if (lineErr) return { ok: false, error: lineErr.message };

  // Tell managers straight away if something is missing.
  const { results } = await loadCountResults(admin, guard.orgId, [branchId], 1);
  const r = results.find((x) => x.countId === count.id);
  if (r && r.flaggedCount > 0) {
    const { data: b } = await admin.from("branches").select("name").eq("id", branchId).maybeSingle();
    void notifyManagers({
      orgId: guard.orgId,
      kind: "item_received",
      title: `Stock count: ${r.missingGrams}g missing at ${b?.name ?? "the shop"}`,
      body: `${r.flaggedCount} strain${r.flaggedCount > 1 ? "s" : ""} short${r.missingValue ? ` (about ${fmtTHB(r.missingValue)})` : ""}. Counted by ${guard.fullName}.`,
      link: "/stock",
    });
  }

  revalidatePath("/clock");
  revalidatePath("/stock");
  return { ok: true };
}

/** Log flower coming in or going out other than a sale. */
export async function logStockMovement(input: {
  itemId: string;
  kind: string;
  grams: string;
  note: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const guard = await requireEmployee("clock.stockMovement");
  if (!guard.ok) return { ok: false, error: guard.error };
  if (!MOVEMENT_KINDS.includes(input.kind as MovementKind)) return { ok: false, error: "Choose what happened." };
  const g = grams(input.grams);
  if (!g) return { ok: false, error: "Enter the grams." };
  if (input.kind === "waste" && !input.note.trim()) return { ok: false, error: "Write why (waste, sample, damaged…)." };

  const admin = createAdminClient();
  const { data: item } = await admin.from("stock_items").select("id").eq("id", input.itemId).eq("org_id", guard.orgId).maybeSingle();
  if (!item) return { ok: false, error: "Choose the strain." };
  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);

  const { error } = await admin.from("stock_movements").insert({
    org_id: guard.orgId,
    branch_id: branchId,
    stock_item_id: input.itemId,
    kind: input.kind,
    grams: g,
    moved_on: countDate(),
    note: input.note.trim().slice(0, 300) || null,
    recorded_by_name: guard.fullName,
    recorded_by_employee_id: guard.employeeId,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/clock");
  revalidatePath("/stock");
  return { ok: true };
}
