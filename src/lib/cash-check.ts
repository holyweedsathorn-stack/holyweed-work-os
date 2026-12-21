import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAll } from "@/lib/fetch-all";
import { addDays } from "@/lib/types";
import { SHOP_SALES_DAY_ROLLOVER_HOUR, SHOP_SALES_TOLERANCE } from "@/lib/shop-sales";

/**
 * Cash short/over per person.
 *
 * Each closing, staff count the drawer (float taken out). The day's
 * difference is counted − Silom's cash (the imported Silom figure when there
 * is one, else the cash staff read off the end-of-day report). Everyone who
 * clocked in at that shop that day shares the day: cash is handled by the
 * whole shift, so this shows a pattern over weeks, not proof about one night.
 */

export type CashDay = {
  branchId: string;
  date: string;
  expected: number;
  counted: number;
  diff: number;
  closedBy: string;
  closedById: string | null;
  staff: { id: string; name: string }[];
  notes: string | null;
};

export type PersonCash = {
  id: string;
  name: string;
  days: number;
  shortDays: number;
  overDays: number;
  /** Sum of the differences on days they worked (negative = short). */
  net: number;
  /** Total of the short days only, as a negative number. */
  shortTotal: number;
  shortRate: number;
  closedDays: number;
  closedShortDays: number;
  /** Short noticeably more often than the shops as a whole. */
  flagged: boolean;
};

const n = (v: unknown) => Number(v ?? 0);

/** The sales day a clock-in belongs to: before the rollover hour it's still the previous day. */
function salesDayOf(iso: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  return Number(get("hour")) < SHOP_SALES_DAY_ROLLOVER_HOUR ? addDays(date, -1) : date;
}

export async function loadCashCheck(admin: SupabaseClient, orgId: string, branchIds: string[], from: string, to: string) {
  const fromTs = `${from}T${String(SHOP_SALES_DAY_ROLLOVER_HOUR).padStart(2, "0")}:00:00+07:00`;
  const toTs = `${addDays(to, 1)}T${String(SHOP_SALES_DAY_ROLLOVER_HOUR).padStart(2, "0")}:00:00+07:00`;

  const [logR, silomR, entriesR, empR] = await Promise.all([
    admin
      .from("shop_sales_log")
      .select("branch_id, sale_date, cash, cash_counted, recorded_by_name, recorded_by_employee_id, notes")
      .eq("org_id", orgId)
      .in("branch_id", branchIds)
      .gte("sale_date", from)
      .lte("sale_date", to)
      .order("sale_date", { ascending: false }),
    admin
      .from("sales_daily")
      .select("branch_id, sale_date, cash, source")
      .eq("org_id", orgId)
      .in("branch_id", branchIds)
      .eq("source", "silom")
      .gte("sale_date", from)
      .lte("sale_date", to),
    fetchAll<{ employee_id: string; branch_id: string; clock_in: string }>((a, b) =>
      admin
        .from("time_entries")
        .select("employee_id, branch_id, clock_in")
        .eq("org_id", orgId)
        .in("branch_id", branchIds)
        .gte("clock_in", fromTs)
        .lt("clock_in", toTs)
        .order("clock_in")
        .range(a, b)
    ),
    admin.from("employees").select("id, full_name").eq("org_id", orgId),
  ]);

  const empName = new Map(((empR.data ?? []) as { id: string; full_name: string }[]).map((e) => [e.id, e.full_name]));
  const silomCash = new Map(
    ((silomR.data ?? []) as { branch_id: string; sale_date: string; cash: number | null }[])
      .filter((r) => r.cash != null)
      .map((r) => [`${r.branch_id}|${r.sale_date}`, n(r.cash)])
  );

  // Who worked each shop each sales day.
  const onShift = new Map<string, Set<string>>();
  for (const e of entriesR.data) {
    const key = `${e.branch_id}|${salesDayOf(e.clock_in)}`;
    if (!onShift.has(key)) onShift.set(key, new Set());
    onShift.get(key)!.add(e.employee_id);
  }

  const days: CashDay[] = (logR.data ?? []).map((r: any) => {
    const key = `${r.branch_id}|${r.sale_date}`;
    const expected = silomCash.get(key) ?? n(r.cash);
    const ids = new Set(onShift.get(key) ?? []);
    // Whoever counted the drawer was there, clocked in or not.
    if (r.recorded_by_employee_id) ids.add(r.recorded_by_employee_id);
    return {
      branchId: r.branch_id,
      date: r.sale_date,
      expected,
      counted: n(r.cash_counted),
      diff: n(r.cash_counted) - expected,
      closedBy: r.recorded_by_name,
      closedById: r.recorded_by_employee_id ?? null,
      staff: [...ids].map((id) => ({ id, name: empName.get(id) ?? "Former staff" })).sort((a, b) => a.name.localeCompare(b.name)),
      notes: r.notes ?? null,
    };
  });

  const isShort = (d: CashDay) => d.diff < -SHOP_SALES_TOLERANCE;
  const isOver = (d: CashDay) => d.diff > SHOP_SALES_TOLERANCE;
  const overallShortRate = days.length ? days.filter(isShort).length / days.length : 0;

  const people = new Map<string, PersonCash>();
  const person = (id: string, name: string) => {
    if (!people.has(id)) {
      people.set(id, { id, name, days: 0, shortDays: 0, overDays: 0, net: 0, shortTotal: 0, shortRate: 0, closedDays: 0, closedShortDays: 0, flagged: false });
    }
    return people.get(id)!;
  };
  for (const d of days) {
    for (const s of d.staff) {
      const p = person(s.id, s.name);
      p.days++;
      p.net += d.diff;
      if (isShort(d)) {
        p.shortDays++;
        p.shortTotal += d.diff;
      }
      if (isOver(d)) p.overDays++;
    }
    if (d.closedById) {
      const p = person(d.closedById, empName.get(d.closedById) ?? d.closedBy);
      p.closedDays++;
      if (isShort(d)) p.closedShortDays++;
    }
  }
  const list = [...people.values()].map((p) => {
    const shortRate = p.days ? p.shortDays / p.days : 0;
    return {
      ...p,
      shortRate,
      // At least 3 short days, and short about twice as often as the shops overall.
      flagged: p.shortDays >= 3 && shortRate >= Math.max(0.2, overallShortRate * 1.8),
    };
  });
  list.sort((a, b) => a.shortTotal - b.shortTotal || b.shortDays - a.shortDays || a.name.localeCompare(b.name));

  return {
    days,
    people: list,
    totals: {
      days: days.length,
      shortDays: days.filter(isShort).length,
      overDays: days.filter(isOver).length,
      short: days.filter(isShort).reduce((s, d) => s + d.diff, 0),
      over: days.filter(isOver).reduce((s, d) => s + d.diff, 0),
      net: days.reduce((s, d) => s + d.diff, 0),
      shortRate: overallShortRate,
    },
  };
}
