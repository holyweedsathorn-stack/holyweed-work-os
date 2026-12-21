import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "@/lib/types";
import { fetchAll } from "@/lib/fetch-all";
import { pickNonOverlappingWindows, type Window } from "@/lib/windows";

/** A count is due once the last one is this old. */
export const STOCK_COUNT_EVERY_DAYS = 7;
/** Differences this small are scale error / drying, not loss: 1g, or 1% of what was expected. */
export const STOCK_TOLERANCE_G = 1;
export const STOCK_TOLERANCE_PCT = 1;

export const MOVEMENT_LABEL: Record<MovementKind, string> = {
  delivery: "Delivery in",
  transfer_in: "Transfer in (from other shop)",
  transfer_out: "Transfer out (to other shop)",
  waste: "Waste / sample / damaged",
};
export type MovementKind = "delivery" | "transfer_in" | "transfer_out" | "waste";
export const MOVEMENT_KINDS = Object.keys(MOVEMENT_LABEL) as MovementKind[];

export type StockItem = { id: string; name: string; price_per_gram: number | null; active: boolean; sort_order: number };
export type StockLink = { stock_item_id: string; product_id: string; grams_per_unit: number };

export type CountLine = {
  itemId: string;
  name: string;
  /** null = not in the previous count (new strain), so nothing to compare. */
  start: number | null;
  inGrams: number;
  outGrams: number;
  sold: number | null;
  expected: number | null;
  counted: number;
  /** counted − expected: negative = missing. */
  diff: number | null;
  value: number | null;
  flagged: boolean;
};

export type CountResult = {
  countId: string;
  branchId: string;
  countedOn: string;
  countedBy: string;
  note: string | null;
  /** Days covered since the previous count (null for the first count). */
  from: string | null;
  /** Silom sales for the whole period were imported; without them nothing can be compared. */
  salesComplete: boolean;
  lines: CountLine[];
  missingGrams: number;
  missingValue: number;
  flaggedCount: number;
};

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export function isFlagged(diff: number, expected: number) {
  return diff < 0 && -diff > Math.max(STOCK_TOLERANCE_G, (expected * STOCK_TOLERANCE_PCT) / 100);
}

/**
 * Every count for the given shops with its shrinkage worked out against the
 * count before it, newest first. `perBranch` limits how many are returned.
 */
export async function loadCountResults(
  admin: SupabaseClient,
  orgId: string,
  branchIds: string[],
  perBranch = 8
): Promise<{ results: CountResult[]; items: StockItem[] }> {
  if (branchIds.length === 0) return { results: [], items: [] };

  const [{ data: itemRows }, { data: linkRows }, { data: countRows }] = await Promise.all([
    admin.from("stock_items").select("id, name, price_per_gram, active, sort_order").eq("org_id", orgId),
    admin.from("stock_item_products").select("stock_item_id, product_id, grams_per_unit, stock_items!inner(org_id)").eq("stock_items.org_id", orgId),
    admin
      .from("stock_counts")
      .select("id, branch_id, counted_on, counted_by_name, note")
      .eq("org_id", orgId)
      .in("branch_id", branchIds)
      .order("counted_on", { ascending: false })
      .limit(perBranch * branchIds.length + branchIds.length * 2),
  ]);
  const items = ((itemRows ?? []) as StockItem[]).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const links = (linkRows ?? []) as unknown as StockLink[];
  const counts = (countRows ?? []) as { id: string; branch_id: string; counted_on: string; counted_by_name: string; note: string | null }[];
  if (counts.length === 0) return { results: [], items };

  // Keep perBranch + 1 per shop (the extra one is the baseline for the oldest shown).
  const byBranch = new Map<string, typeof counts>();
  for (const c of counts) {
    const list = byBranch.get(c.branch_id) ?? [];
    if (list.length < perBranch + 1) list.push(c);
    byBranch.set(c.branch_id, list);
  }
  const kept = [...byBranch.values()].flat();
  const earliest = kept.reduce((m, c) => (c.counted_on < m ? c.counted_on : m), kept[0].counted_on);
  const latest = kept.reduce((m, c) => (c.counted_on > m ? c.counted_on : m), kept[0].counted_on);

  const productIds = links.map((l) => l.product_id);
  const [{ data: lineRows }, { data: moves }, { data: sales }] = await Promise.all([
    fetchAll<{ count_id: string; stock_item_id: string; grams: number }>((a, b) =>
      admin.from("stock_count_lines").select("count_id, stock_item_id, grams").in("count_id", kept.map((c) => c.id)).order("count_id").range(a, b)
    ),
    fetchAll<{ branch_id: string; stock_item_id: string; kind: MovementKind; grams: number; moved_on: string }>((a, b) =>
      admin
        .from("stock_movements")
        .select("branch_id, stock_item_id, kind, grams, moved_on")
        .eq("org_id", orgId)
        .in("branch_id", branchIds)
        .gt("moved_on", earliest)
        .lte("moved_on", latest)
        .order("id")
        .range(a, b)
    ),
    productIds.length === 0
      ? Promise.resolve({ data: [] as any[], error: null })
      : fetchAll<any>((a, b) =>
          admin
            .from("product_sales")
            .select("branch_id, product_id, units, revenue, period_start, period_end, imported_at")
            .in("branch_id", branchIds)
            .in("product_id", productIds)
            .gte("period_start", addDays(earliest, 1))
            .lte("period_start", latest)
            .order("id")
            .range(a, b)
        ),
  ]);

  const linesByCount = new Map<string, Map<string, number>>();
  for (const l of lineRows) {
    const m = linesByCount.get(l.count_id) ?? new Map<string, number>();
    m.set(l.stock_item_id, Number(l.grams));
    linesByCount.set(l.count_id, m);
  }
  const linkByProduct = new Map(links.map((l) => [l.product_id, l]));
  const itemById = new Map(items.map((i) => [i.id, i]));

  const results: CountResult[] = [];
  for (const [branchId, list] of byBranch) {
    // list is newest first; compare each with the one after it.
    for (let i = 0; i < Math.min(list.length, perBranch); i++) {
      const c = list[i];
      const prev = list[i + 1] ?? null;
      const counted = linesByCount.get(c.id) ?? new Map<string, number>();
      const before = prev ? linesByCount.get(prev.id) ?? new Map<string, number>() : null;
      const from = prev ? addDays(prev.counted_on, 1) : null;

      // Silom exports inside the period, each stretch of days counted once.
      let salesComplete = false;
      const soldBy = new Map<string, { grams: number; revenue: number }>();
      if (from) {
        const inPeriod = (sales as any[]).filter(
          (s) => s.branch_id === branchId && s.period_start >= from && (s.period_end ?? s.period_start) <= c.counted_on
        );
        const windows = new Map<string, Window>();
        for (const s of inPeriod) {
          const key = `${s.period_start}|${s.period_end ?? s.period_start}`;
          const seen = windows.get(key);
          if (!seen || (s.imported_at ?? "") > seen.importedAt) {
            windows.set(key, { key, start: s.period_start, end: s.period_end ?? s.period_start, importedAt: s.imported_at ?? "" });
          }
        }
        const use = pickNonOverlappingWindows([...windows.values()]);
        const useKeys = new Set(use.map((w) => w.key));
        let covered = 0;
        for (const w of use) covered += Math.round((Date.parse(w.end) - Date.parse(w.start)) / 86400000) + 1;
        const days = Math.round((Date.parse(c.counted_on) - Date.parse(from)) / 86400000) + 1;
        salesComplete = covered >= days;
        for (const s of inPeriod) {
          if (!useKeys.has(`${s.period_start}|${s.period_end ?? s.period_start}`)) continue;
          const link = linkByProduct.get(s.product_id);
          if (!link) continue;
          const x = soldBy.get(link.stock_item_id) ?? { grams: 0, revenue: 0 };
          x.grams += Number(s.units || 0) * Number(link.grams_per_unit);
          x.revenue += Number(s.revenue || 0);
          soldBy.set(link.stock_item_id, x);
        }
      }

      const lines: CountLine[] = [];
      for (const [itemId, grams] of counted) {
        const item = itemById.get(itemId);
        const start = before?.get(itemId) ?? null;
        const mv = (moves as any[]).filter(
          (m) => m.branch_id === branchId && m.stock_item_id === itemId && from && m.moved_on >= from && m.moved_on <= c.counted_on
        );
        const inGrams = mv.filter((m) => m.kind === "delivery" || m.kind === "transfer_in").reduce((t, m) => t + Number(m.grams), 0);
        const outGrams = mv.filter((m) => m.kind === "transfer_out" || m.kind === "waste").reduce((t, m) => t + Number(m.grams), 0);
        const sold = soldBy.get(itemId);
        const soldGrams = from && salesComplete ? round(sold?.grams ?? 0) : null;
        const expected = start !== null && soldGrams !== null ? round(start + inGrams - outGrams - soldGrams) : null;
        const diff = expected !== null ? round(grams - expected) : null;
        const pricePerGram = sold && sold.grams > 0 ? sold.revenue / sold.grams : item?.price_per_gram ?? null;
        lines.push({
          itemId,
          name: item?.name ?? "Removed strain",
          start,
          inGrams: round(inGrams),
          outGrams: round(outGrams),
          sold: soldGrams,
          expected,
          counted: grams,
          diff,
          value: diff !== null && pricePerGram ? round(diff * pricePerGram, 0) : null,
          flagged: diff !== null && expected !== null && isFlagged(diff, expected),
        });
      }
      lines.sort((a, b) => (a.diff ?? 0) - (b.diff ?? 0) || a.name.localeCompare(b.name));
      const missing = lines.filter((l) => l.flagged);
      results.push({
        countId: c.id,
        branchId,
        countedOn: c.counted_on,
        countedBy: c.counted_by_name,
        note: c.note,
        from,
        salesComplete,
        lines,
        missingGrams: round(missing.reduce((t, l) => t - (l.diff ?? 0), 0)),
        missingValue: round(missing.reduce((t, l) => t - (l.value ?? 0), 0), 0),
        flaggedCount: missing.length,
      });
    }
  }
  results.sort((a, b) => b.countedOn.localeCompare(a.countedOn) || a.branchId.localeCompare(b.branchId));
  return { results, items };
}

/** When each shop last counted, for "count due" banners. */
export async function lastCountDates(admin: SupabaseClient, orgId: string): Promise<Map<string, string>> {
  const { data } = await admin
    .from("stock_counts")
    .select("branch_id, counted_on")
    .eq("org_id", orgId)
    .order("counted_on", { ascending: false })
    .limit(50);
  const out = new Map<string, string>();
  for (const r of data ?? []) if (!out.has(r.branch_id as string)) out.set(r.branch_id as string, r.counted_on as string);
  return out;
}
