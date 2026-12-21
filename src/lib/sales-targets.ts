import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "@/lib/types";

/**
 * Monthly sales targets, split into days.
 *
 * The month's target is shared across its days by weekday: each weekday's
 * weight is its average revenue over the 8 weeks before the month, so a
 * busy Saturday carries more of the target than a quiet Monday. A shop with
 * no history splits evenly.
 *
 * Silom only syncs at night, so progress runs up to yesterday.
 */

export type ShopScore = {
  branchId: string;
  name: string;
  month: string;
  target: number | null;
  /** Up to and including `upTo`. */
  actual: number;
  targetToDate: number;
  /** Where the month ends at the current pace (null with no target or no days yet). */
  projected: number | null;
  week: { actual: number; target: number; from: string };
  yesterday: { date: string; actual: number | null; target: number };
  /** Days in a row, back from yesterday, that hit their daily target. */
  streak: number;
  /** Best day this month. */
  best: { date: string; actual: number } | null;
  /** Each day of the month so far (for the little bar strip). */
  days: { date: string; actual: number | null; target: number }[];
};

const n = (v: unknown) => Number(v ?? 0);
export const monthStart = (date: string) => `${date.slice(0, 7)}-01`;
const monthEnd = (month: string) => addDays(`${addDays(month, 32).slice(0, 7)}-01`, -1);
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
function daysOf(from: string, to: string) {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Target for each day of `month`, given the month's amount and earlier sales. */
export function splitTarget(month: string, amount: number, history: { sale_date: string; revenue: number }[]) {
  const sums = Array(7).fill(0);
  const counts = Array(7).fill(0);
  for (const r of history) {
    if (n(r.revenue) <= 0) continue;
    sums[weekday(r.sale_date)] += n(r.revenue);
    counts[weekday(r.sale_date)]++;
  }
  const avg = sums.map((s, i) => (counts[i] ? s / counts[i] : 0));
  const known = avg.filter((a) => a > 0);
  const fill = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  const weight = avg.map((a) => a || fill);
  const days = daysOf(month, monthEnd(month));
  const total = days.reduce((s, d) => s + weight[weekday(d)], 0);
  return new Map(days.map((d) => [d, (amount * weight[weekday(d)]) / total]));
}

export async function loadScoreboard(
  admin: SupabaseClient,
  orgId: string,
  shops: { id: string; name: string }[],
  today: string
): Promise<ShopScore[]> {
  const upTo = addDays(today, -1);
  const month = monthStart(upTo);
  const prevMonth = monthStart(addDays(month, -1));
  const historyFrom = addDays(prevMonth, -56);
  const ids = shops.map((s) => s.id);
  if (ids.length === 0) return [];

  const [{ data: targets }, { data: sales }] = await Promise.all([
    admin.from("sales_targets").select("branch_id, month, amount").eq("org_id", orgId).in("branch_id", ids).in("month", [month, prevMonth]),
    admin
      .from("sales_daily")
      .select("branch_id, sale_date, revenue")
      .eq("org_id", orgId)
      .in("branch_id", ids)
      .gte("sale_date", historyFrom)
      .lte("sale_date", upTo)
      .order("sale_date")
      .limit(2000),
  ]);

  return shops.map((shop) => {
    const rows = ((sales ?? []) as { branch_id: string; sale_date: string; revenue: number }[]).filter((r) => r.branch_id === shop.id);
    const rev = new Map(rows.map((r) => [r.sale_date, n(r.revenue)]));
    const amountFor = (m: string) => {
      const t = (targets ?? []).find((x: any) => x.branch_id === shop.id && x.month === m) as { amount: number } | undefined;
      return t ? n(t.amount) : null;
    };
    const split = (m: string) => {
      const amount = amountFor(m);
      if (amount == null) return null;
      const before = rows.filter((r) => r.sale_date < m && r.sale_date >= addDays(m, -56));
      return splitTarget(m, amount, before);
    };
    const cur = split(month);
    const prev = split(prevMonth);
    const dayTarget = (d: string) => (d >= month ? cur : prev)?.get(d) ?? 0;

    const monthDays = daysOf(month, upTo);
    const actual = monthDays.reduce((s, d) => s + (rev.get(d) ?? 0), 0);
    const targetToDate = monthDays.reduce((s, d) => s + dayTarget(d), 0);
    const target = amountFor(month);

    const dow = weekday(upTo);
    const weekFrom = addDays(upTo, -((dow + 6) % 7)); // Monday
    const weekDays = daysOf(weekFrom, upTo);

    let streak = 0;
    for (let d = upTo; d >= prevMonth; d = addDays(d, -1)) {
      const t = dayTarget(d);
      if (!t || !rev.has(d) || (rev.get(d) ?? 0) < t) break;
      streak++;
    }

    let best: ShopScore["best"] = null;
    for (const d of monthDays) {
      const a = rev.get(d);
      if (a != null && (!best || a > best.actual)) best = { date: d, actual: a };
    }

    return {
      branchId: shop.id,
      name: shop.name,
      month,
      target,
      actual,
      targetToDate,
      projected: target && targetToDate > 0 ? (actual / targetToDate) * target : null,
      week: {
        from: weekFrom,
        actual: weekDays.reduce((s, d) => s + (rev.get(d) ?? 0), 0),
        target: weekDays.reduce((s, d) => s + dayTarget(d), 0),
      },
      yesterday: { date: upTo, actual: rev.has(upTo) ? rev.get(upTo)! : null, target: dayTarget(upTo) },
      streak,
      best,
      days: monthDays.map((d) => ({ date: d, actual: rev.has(d) ? rev.get(d)! : null, target: dayTarget(d) })),
    };
  });
}
