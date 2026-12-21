import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, bangkokToday } from "@/lib/types";

/**
 * Daily sales from the nightly Silom dashboard snapshot.
 *
 * sales_daily used to be filled only by someone uploading a Silom export on
 * Import sales, which gets forgotten. The 23:55 cron already reads Silom's
 * dashboard (today's sales, profit, discount, bills) into pos_live_snapshots;
 * this turns each day's last late-evening snapshot into that day's
 * sales_daily row (source 'silom_live').
 *
 * Precedence for a day: an uploaded Silom export ('silom') always wins and
 * is never touched; the snapshot replaces a staff-only row ('staff') or an
 * older snapshot. The dashboard doesn't split payments, so cash / card /
 * PromptPay / delivery come from the staff end-of-day log when there is one.
 *
 * Re-running is harmless, and each run also back-fills any recent day that
 * has a snapshot but no export.
 */

export const SILOM_LIVE_SOURCE = "silom_live";
/** Only snapshots taken this late (Bangkok) count as the day's total. */
const LATEST_FROM_HOUR = 22;
const BACKFILL_DAYS = 45;

type Snapshot = {
  captured_at: string;
  sales: number | null;
  profit: number | null;
  discount: number | null;
  bill_count: number | null;
  grand_total: number | null;
};

function bangkokDateHour(iso: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

export async function fillDailySalesFromSnapshots(
  admin: SupabaseClient,
  orgId: string,
  branchId: string
): Promise<{ filled: string[]; error?: string }> {
  const since = addDays(bangkokToday(), -BACKFILL_DAYS);

  const { data: snaps, error } = await admin
    .from("pos_live_snapshots")
    .select("captured_at, sales, profit, discount, bill_count, grand_total")
    .eq("branch_id", branchId)
    .gte("captured_at", `${since}T00:00:00+07:00`)
    .order("captured_at", { ascending: true })
    .returns<Snapshot[]>();
  if (error) return { filled: [], error: error.message };

  // Latest late-evening snapshot per Bangkok day.
  const byDay = new Map<string, Snapshot>();
  for (const s of snaps ?? []) {
    const { date, hour } = bangkokDateHour(s.captured_at);
    if (hour < LATEST_FROM_HOUR) continue;
    const revenue = s.grand_total ?? s.sales;
    // A failed read comes back as 0; don't let it stand for the day.
    if (revenue == null || Number(revenue) <= 0) continue;
    byDay.set(date, s);
  }
  if (byDay.size === 0) return { filled: [] };
  const dates = [...byDay.keys()];

  const [{ data: existing }, { data: logs }] = await Promise.all([
    admin
      .from("sales_daily")
      .select("sale_date, source, cash, card, promptpay, delivery")
      .eq("branch_id", branchId)
      .in("sale_date", dates),
    admin
      .from("shop_sales_log")
      .select("sale_date, cash, card, promptpay, delivery")
      .eq("branch_id", branchId)
      .in("sale_date", dates),
  ]);
  const existingBy = new Map((existing ?? []).map((r) => [r.sale_date as string, r]));
  const logBy = new Map((logs ?? []).map((r) => [r.sale_date as string, r]));

  const rows = [];
  for (const [date, s] of byDay) {
    const prev = existingBy.get(date);
    if (prev?.source === "silom") continue;
    const log = logBy.get(date);
    const pay = log ?? (prev?.source === "staff" ? prev : null);
    const revenue = Number(s.grand_total ?? s.sales);
    rows.push({
      org_id: orgId,
      branch_id: branchId,
      sale_date: date,
      revenue,
      // Silom's dashboard "Sales" is already after discounts (it matches the
      // export's net per day), so gross is that plus the discount.
      gross_sales: revenue + Number(s.discount ?? 0),
      discount: s.discount,
      profit: s.profit,
      cost: s.profit != null ? Math.max(0, revenue - Number(s.profit)) : null,
      bill_count: s.bill_count,
      cash: pay ? Number(pay.cash) : null,
      card: pay ? Number(pay.card) : null,
      promptpay: pay ? Number(pay.promptpay) : null,
      delivery: pay ? Number(pay.delivery) : null,
      source: SILOM_LIVE_SOURCE,
    });
  }
  if (rows.length === 0) return { filled: [] };

  const { error: upErr } = await admin.from("sales_daily").upsert(rows, { onConflict: "branch_id,sale_date" });
  if (upErr) return { filled: [], error: upErr.message };
  return { filled: rows.map((r) => r.sale_date) };
}
