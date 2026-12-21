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

export type TargetSuggestion = {
  /** Where the month lands if sales carry on at the last 4 weeks' pace. */
  pace: number;
  /** A realistic goal: a little above pace, or winning back part of a recent drop. */
  recommended: number;
  /** A push: +12% on pace, or back to the 8-week level if sales have dropped. */
  stretch: number;
  /** Average sales per day over the last 4 weeks. */
  recentPerDay: number;
  /** Last 4 weeks vs. the 4 weeks before (0.1 = up 10%). */
  trend: number;
  why: string;
};

const round1k = (v: number) => Math.round(v / 1000) * 1000;
const baht = (v: number) => `฿${Math.round(v).toLocaleString("en-US")}`;

/**
 * Suggested targets for this month and next, from the last 8 weeks of sales.
 * The weekday pattern comes from all 8 weeks; the level from the last 4, so a
 * recent slowdown or pick-up counts. Days already sold this month are taken
 * as they are. Needs at least 2 weeks of sales.
 */
export function suggestTarget(month: string, history: { sale_date: string; revenue: number }[], today: string): TargetSuggestion | null {
  const upTo = addDays(today, -1);
  const from = addDays(upTo, -55);
  const hist = history.filter((r) => r.sale_date >= from && r.sale_date <= upTo && n(r.revenue) > 0);
  if (hist.length < 14) return null;

  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const cut = addDays(upTo, -27);
  const recent = mean(hist.filter((r) => r.sale_date >= cut).map((r) => n(r.revenue)));
  const older = mean(hist.filter((r) => r.sale_date < cut).map((r) => n(r.revenue)));
  const overall = mean(hist.map((r) => n(r.revenue)));
  if (!recent || !overall) return null;
  const trend = older ? recent / older - 1 : 0;

  const sums = Array(7).fill(0);
  const counts = Array(7).fill(0);
  for (const r of hist) {
    sums[weekday(r.sale_date)] += n(r.revenue);
    counts[weekday(r.sale_date)]++;
  }
  // Each weekday's usual share, scaled to the recent level.
  const expected = (d: string) => {
    const w = weekday(d);
    return ((counts[w] ? sums[w] / counts[w] : overall) / overall) * recent;
  };

  const sold = new Map(history.map((r) => [r.sale_date, n(r.revenue)]));
  let actual = 0;
  let rest = 0;
  for (const d of daysOf(month, monthEnd(month))) {
    if (d <= upTo) actual += sold.get(d) ?? 0;
    else rest += expected(d);
  }
  const dropping = trend < -0.05;
  const lift = dropping ? Math.min(-trend / 2, 0.15) : 0.05;
  const pace = actual + rest;
  const recommended = actual + rest * (1 + lift);
  const stretch = actual + Math.max(rest * 1.12, dropping && older ? (rest * older) / recent : 0);

  const pct = Math.round(Math.abs(trend) * 100);
  const move = pct < 3 ? "steady on" : trend > 0 ? `up ${pct}% on` : `down ${pct}% on`;
  const why =
    `Last 4 weeks ${baht(recent)}/day, ${move} the 4 weeks before. ` +
    (actual > 0 ? `${baht(actual)} sold so far; at this pace the month ends near ${baht(round1k(pace))}. ` : `At this pace the month makes about ${baht(round1k(pace))}. `) +
    (dropping ? `Suggested wins back about half the drop; stretch is the level from 8 weeks ago.` : `Suggested is 5% above pace; stretch is 12% above.`);

  return { pace: round1k(pace), recommended: round1k(recommended), stretch: round1k(stretch), recentPerDay: Math.round(recent), trend, why };
}

/** Suggestions for each shop for `months`, keyed `${branchId}|${month}`. */
export async function loadTargetSuggestions(admin: SupabaseClient, orgId: string, shopIds: string[], months: string[], today: string) {
  const out = new Map<string, TargetSuggestion>();
  if (shopIds.length === 0) return out;
  const { data } = await admin
    .from("sales_daily")
    .select("branch_id, sale_date, revenue")
    .eq("org_id", orgId)
    .in("branch_id", shopIds)
    .gte("sale_date", addDays(today, -70))
    .lte("sale_date", addDays(today, -1))
    .limit(2000);
  const rows = (data ?? []) as { branch_id: string; sale_date: string; revenue: number }[];
  for (const id of shopIds) {
    const mine = rows.filter((r) => r.branch_id === id);
    for (const m of months) {
      const s = suggestTarget(m, mine, today);
      if (s) out.set(`${id}|${m}`, s);
    }
  }
  return out;
}
