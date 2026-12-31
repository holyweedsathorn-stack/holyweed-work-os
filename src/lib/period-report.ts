import { createAdminClient } from "@/lib/supabase/admin";
import { addDays, bangkokToday } from "@/lib/types";
import { SHOP_SALES_TOLERANCE } from "@/lib/shop-sales";

/**
 * Daily, weekly and monthly business reports: sales per shop (from Silom,
 * or the staff end-of-day log when Silom is missing), the cash count,
 * expenses (staff and management), Holy Bistro, hostel check-ins and hours
 * worked — with automatic flags for anything that needs checking.
 *
 * Built live from the data each time, so a report opened later includes
 * anything imported or corrected since. Hostel room revenue lives in the
 * PMS and isn't included yet; the hostel part is occupancy only.
 */

export type ReportKind = "daily" | "weekly" | "monthly";

export type Period = {
  kind: ReportKind;
  /** daily: YYYY-MM-DD · weekly: the Monday, YYYY-MM-DD · monthly: YYYY-MM */
  key: string;
  from: string;
  to: string;
  label: string;
  /** The period compared against: same weekday last week, last week, last month. */
  prev: { from: string; to: string; label: string };
};

export type Flag = { level: "bad" | "warn"; text: string };

export type ShopLine = {
  branchId: string;
  name: string;
  revenue: number;
  prevRevenue: number;
  cash: number;
  card: number;
  promptpay: number;
  delivery: number;
  /** Gross profit where Silom supplied cost; null when no day in the period had it. */
  grossProfit: number | null;
  bills: number;
  daysFromSilom: number;
  daysFromStaff: number;
  daysMissing: number;
  /** Counted drawer cash minus Silom cash, over the days staff counted. */
  cashDiff: number;
  cashDaysCounted: number;
  expenses: number;
  hours: number;
};

export type PeriodReport = {
  period: Period;
  shops: ShopLine[];
  total: { revenue: number; prevRevenue: number; expenses: number; hours: number };
  expenses: {
    byCategory: { category: string; amount: number }[];
    byPaidFrom: { paidFrom: string; amount: number }[];
    shared: number;
    largest: { date: string; description: string; amount: number; shop: string; by: string }[];
  };
  bistro: { revenue: number; prevRevenue: number; cash: number; card: number; promptpay: number; delivery: number; daysLogged: number };
  hostel: { checkIns: number; checkOuts: number; inHouse: number; bySource: { source: string; count: number }[] };
  flags: Flag[];
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LARGE_EXPENSE = 5000;
const FORGOT_CLOCK_OUT_HOURS = 14;

const SOURCE_LABEL: Record<string, string> = {
  booking_com: "Booking.com",
  agoda: "Agoda",
  airbnb: "Airbnb",
  hostelworld: "Hostelworld",
  direct: "Direct",
  trip_com: "Trip.com",
  expedia: "Expedia",
  walk_in: "Walk-in",
  other: "Other",
};

function sourceLabel(source: string) {
  return SOURCE_LABEL[source] ?? source.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

function weekday(date: string) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}
function dayLabel(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
function monthEnd(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}
function daysBetween(from: string, to: string) {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
const baht = (n: number) => `฿${Math.round(n).toLocaleString("en-US")}`;

/** Parse and validate a period from its kind and key; null if it's not a real one. */
export function periodFor(kind: string, key: string): Period | null {
  if (kind === "daily" && /^\d{4}-\d{2}-\d{2}$/.test(key)) {
    const prev = addDays(key, -7);
    return { kind, key, from: key, to: key, label: dayLabel(key), prev: { from: prev, to: prev, label: `last ${WEEKDAYS[weekday(key)]}` } };
  }
  if (kind === "weekly" && /^\d{4}-\d{2}-\d{2}$/.test(key) && weekday(key) === 1) {
    const to = addDays(key, 6);
    const pf = addDays(key, -7);
    return {
      kind,
      key,
      from: key,
      to,
      label: `Week ${dayLabel(key)} – ${dayLabel(to)}`,
      prev: { from: pf, to: addDays(pf, 6), label: "the week before" },
    };
  }
  if (kind === "monthly" && /^\d{4}-\d{2}$/.test(key)) {
    const [y, m] = key.split("-").map(Number);
    const p = shiftMonth(key, -1);
    const [py, pm] = p.split("-").map(Number);
    return {
      kind,
      key,
      from: `${key}-01`,
      to: monthEnd(key),
      label: `${MONTHS[m - 1]} ${y}`,
      prev: { from: `${p}-01`, to: monthEnd(p), label: `${MONTHS[pm - 1]} ${py}` },
    };
  }
  return null;
}

/** The most recent finished period of each kind, as of today in Bangkok. */
export function latestPeriods(today = bangkokToday()) {
  const yesterday = addDays(today, -1);
  const thisMonday = addDays(today, -((weekday(today) + 6) % 7));
  return {
    daily: yesterday,
    weekly: addDays(thisMonday, -7),
    monthly: shiftMonth(today.slice(0, 7), -1),
  };
}

/** Recent finished periods for the reports list. */
export function recentPeriods(today = bangkokToday()) {
  const l = latestPeriods(today);
  return {
    daily: Array.from({ length: 7 }, (_, i) => addDays(l.daily, -i)),
    weekly: Array.from({ length: 5 }, (_, i) => addDays(l.weekly, -7 * i)),
    monthly: [today.slice(0, 7), ...Array.from({ length: 3 }, (_, i) => shiftMonth(l.monthly, -i))],
  };
}

type Sale = { branch_id: string; sale_date: string; revenue: number; cost: number | null; profit: number | null; bill_count: number | null; cash: number | null; card: number | null; promptpay: number | null; delivery: number | null; source: string | null };
type StaffLog = { branch_id: string; sale_date: string; cash: number; card: number; promptpay: number; delivery: number; hostel_ota?: number | null; cash_counted: number };
type Expense = { branch_id: string | null; expense_date: string; category: string; amount: number; description: string | null; logged_by_name: string; logged_by_user: string | null; paid_from: string | null };
type Bistro = { sale_date: string; cash: number; card: number; promptpay: number; grab: number; line_man: number };
type Entry = { employee_id: string; branch_id: string; clock_in: string; clock_out: string | null };
type Stay = { booking_source: string; checked_in_at: string; checked_out_at: string | null };

const n = (v: number | null | undefined) => Number(v ?? 0);

export async function buildPeriodReport(orgId: string, period: Period): Promise<PeriodReport> {
  const admin = createAdminClient();
  const { from, to, prev } = period;
  // Timestamps: the Bangkok day boundaries of the period.
  const fromTs = `${from}T00:00:00+07:00`;
  const toTs = `${addDays(to, 1)}T00:00:00+07:00`;

  const [branchesR, salesR, prevSalesR, logR, expR, bistroR, prevBistroR, entriesR, staysInR, staysOutR, inHouseR, empR] =
    await Promise.all([
      admin.from("branches").select("id, name").eq("org_id", orgId).order("name"),
      admin.from("sales_daily").select("branch_id, sale_date, revenue, cost, profit, bill_count, cash, card, promptpay, delivery, source").eq("org_id", orgId).gte("sale_date", from).lte("sale_date", to),
      admin.from("sales_daily").select("branch_id, revenue").eq("org_id", orgId).gte("sale_date", prev.from).lte("sale_date", prev.to),
      admin.from("shop_sales_log").select("branch_id, sale_date, cash, card, promptpay, delivery, hostel_ota, cash_counted").eq("org_id", orgId).gte("sale_date", from).lte("sale_date", to),
      admin.from("expense_entries").select("branch_id, expense_date, category, amount, description, logged_by_name, logged_by_user, paid_from").eq("org_id", orgId).gte("expense_date", from).lte("expense_date", to),
      admin.from("bistro_sales_daily").select("sale_date, cash, card, promptpay, grab, line_man").eq("org_id", orgId).gte("sale_date", from).lte("sale_date", to),
      admin.from("bistro_sales_daily").select("cash, card, promptpay, grab, line_man").eq("org_id", orgId).gte("sale_date", prev.from).lte("sale_date", prev.to),
      admin.from("time_entries").select("employee_id, branch_id, clock_in, clock_out").eq("org_id", orgId).gte("clock_in", fromTs).lt("clock_in", toTs),
      admin.from("hostel_stays").select("booking_source, checked_in_at, checked_out_at").eq("org_id", orgId).gte("checked_in_at", fromTs).lt("checked_in_at", toTs),
      admin.from("hostel_stays").select("id", { count: "exact", head: true }).eq("org_id", orgId).gte("checked_out_at", fromTs).lt("checked_out_at", toTs),
      admin.from("hostel_stays").select("id", { count: "exact", head: true }).eq("org_id", orgId).lt("checked_in_at", toTs).or(`checked_out_at.is.null,checked_out_at.gte.${toTs}`),
      admin.from("employees").select("id, full_name").eq("org_id", orgId),
    ]);

  const branches = (branchesR.data ?? []) as { id: string; name: string }[];
  const sales = (salesR.data ?? []) as Sale[];
  const prevSales = (prevSalesR.data ?? []) as { branch_id: string; revenue: number }[];
  // A table that doesn't exist yet (migration not run) just means no data.
  const logs = (logR.error ? [] : logR.data ?? []) as StaffLog[];
  const expenses = (expR.data ?? []) as Expense[];
  const bistro = (bistroR.data ?? []) as Bistro[];
  const prevBistro = (prevBistroR.data ?? []) as Omit<Bistro, "sale_date">[];
  const entries = (entriesR.data ?? []) as Entry[];
  const stays = (staysInR.data ?? []) as Stay[];
  const empName = new Map(((empR.data ?? []) as { id: string; full_name: string }[]).map((e) => [e.id, e.full_name]));
  const branchName = new Map(branches.map((b) => [b.id, b.name]));

  const today = bangkokToday();
  // Only days that are over count as "missing" anything.
  const finishedDays = daysBetween(from, to).filter((d) => d < today);
  const flags: Flag[] = [];
  const now = Date.now();

  const shops: ShopLine[] = branches.map((b) => {
    const s = sales.filter((r) => r.branch_id === b.id);
    const l = logs.filter((r) => r.branch_id === b.id);
    const saleBy = new Map(s.map((r) => [r.sale_date, r]));
    const logBy = new Map(l.map((r) => [r.sale_date, r]));
    const withCost = s.filter((r) => r.profit != null || r.cost != null);

    let cashDiff = 0;
    for (const log of l) {
      const silom = saleBy.get(log.sale_date);
      const silomCash = silom && silom.source === "silom" ? n(silom.cash) : n(log.cash);
      const d = n(log.cash_counted) - silomCash;
      cashDiff += d;
      if (Math.abs(d) > SHOP_SALES_TOLERANCE) {
        flags.push({ level: "bad", text: `${b.name} ${dayLabel(log.sale_date)}: cash ${d < 0 ? "short" : "over"} ${baht(Math.abs(d))}` });
      }
      if (silom && silom.source === "silom_live") {
        const d = n(log.cash) + n(log.card) + n(log.promptpay) + n(log.delivery) + n(log.hostel_ota) - n(silom.revenue);
        if (Math.abs(d) > SHOP_SALES_TOLERANCE) {
          flags.push({ level: "warn", text: `${b.name} ${dayLabel(log.sale_date)}: staff total differs from Silom by ${d > 0 ? "+" : "−"}${baht(Math.abs(d))}` });
        }
      }
      if (silom && silom.source === "silom") {
        const diffs = (["cash", "card", "promptpay", "delivery"] as const)
          .map((k) => ({ k, d: n(log[k]) - n(silom[k]) }))
          .filter((x) => Math.abs(x.d) > SHOP_SALES_TOLERANCE);
        if (diffs.length) {
          flags.push({
            level: "warn",
            text: `${b.name} ${dayLabel(log.sale_date)}: staff figures differ from Silom (${diffs
              .map((x) => `${x.k === "promptpay" ? "PromptPay" : x.k[0].toUpperCase() + x.k.slice(1)} ${x.d > 0 ? "+" : "−"}${baht(Math.abs(x.d))}`)
              .join(", ")})`,
          });
        }
      }
    }

    const missing = finishedDays.filter((d) => !saleBy.has(d));
    if (missing.length) {
      flags.push({
        level: "bad",
        text: `${b.name}: no sales recorded for ${missing.length === 1 ? dayLabel(missing[0]) : `${missing.length} days`}`,
      });
    }
    // Staff log missing on days Silom has — only once staff logging has started.
    const firstLog = logs.length ? logs.map((r) => r.sale_date).sort()[0] : null;
    if (firstLog) {
      const notLogged = finishedDays.filter((d) => d >= firstLog && saleBy.has(d) && !logBy.has(d));
      if (notLogged.length) {
        flags.push({
          level: "warn",
          text: `${b.name}: staff didn't log end-of-day sales on ${notLogged.length === 1 ? dayLabel(notLogged[0]) : `${notLogged.length} days`}`,
        });
      }
    }

    // Shifts still open count up to the end of the period, at most
    // FORGOT_CLOCK_OUT_HOURS: a forgotten clock-out is flagged, not counted.
    const periodEnd = new Date(toTs).getTime();
    const hours = entries
      .filter((e) => e.branch_id === b.id)
      .reduce((sum, e) => {
        const start = new Date(e.clock_in).getTime();
        const end = e.clock_out ? new Date(e.clock_out).getTime() : Math.min(now, periodEnd, start + FORGOT_CLOCK_OUT_HOURS * 3600000);
        return sum + Math.max(0, end - start) / 3600000;
      }, 0);

    return {
      branchId: b.id,
      name: b.name,
      revenue: s.reduce((x, r) => x + n(r.revenue), 0),
      prevRevenue: prevSales.filter((r) => r.branch_id === b.id).reduce((x, r) => x + n(r.revenue), 0),
      cash: s.reduce((x, r) => x + n(r.cash), 0),
      card: s.reduce((x, r) => x + n(r.card), 0),
      promptpay: s.reduce((x, r) => x + n(r.promptpay), 0),
      delivery: s.reduce((x, r) => x + n(r.delivery), 0),
      grossProfit: withCost.length ? withCost.reduce((x, r) => x + (r.profit != null ? n(r.profit) : n(r.revenue) - n(r.cost)), 0) : null,
      bills: s.reduce((x, r) => x + n(r.bill_count), 0),
      daysFromSilom: s.filter((r) => r.source === "silom" || r.source === "silom_live").length,
      daysFromStaff: s.filter((r) => r.source === "staff").length,
      daysMissing: missing.length,
      cashDiff,
      cashDaysCounted: l.length,
      expenses: expenses.filter((e) => e.branch_id === b.id).reduce((x, e) => x + n(e.amount), 0),
      hours: Math.round(hours * 10) / 10,
    };
  });

  // Silom not imported: informational, the staff figures stand in.
  for (const sh of shops) {
    if (sh.daysFromStaff > 0) {
      flags.push({ level: "warn", text: `${sh.name}: Silom not imported for ${sh.daysFromStaff} day${sh.daysFromStaff > 1 ? "s" : ""} (staff figures used)` });
    }
  }

  // Forgotten clock-outs.
  for (const e of entries) {
    if (e.clock_out) continue;
    const h = (now - new Date(e.clock_in).getTime()) / 3600000;
    if (h > FORGOT_CLOCK_OUT_HOURS) {
      flags.push({ level: "warn", text: `${empName.get(e.employee_id) ?? "Someone"} still clocked in after ${Math.floor(h)}h (${branchName.get(e.branch_id) ?? ""})` });
    }
  }

  // Expenses.
  const byCat = new Map<string, number>();
  const byPaid = new Map<string, number>();
  for (const e of expenses) {
    byCat.set(e.category, (byCat.get(e.category) ?? 0) + n(e.amount));
    const p = e.paid_from ?? "shop";
    byPaid.set(p, (byPaid.get(p) ?? 0) + n(e.amount));
  }
  const largest = [...expenses]
    .sort((a, b) => n(b.amount) - n(a.amount))
    .slice(0, 5)
    .map((e) => ({
      date: e.expense_date,
      description: e.description ?? "—",
      amount: n(e.amount),
      shop: e.branch_id ? branchName.get(e.branch_id) ?? "—" : "Shared",
      by: e.logged_by_name,
    }));
  for (const e of expenses) {
    if (n(e.amount) >= LARGE_EXPENSE && !e.logged_by_user) {
      flags.push({ level: "warn", text: `Large staff expense: ${baht(n(e.amount))} at ${e.branch_id ? branchName.get(e.branch_id) : "—"} — ${e.description ?? "no description"} (${e.logged_by_name})` });
    }
  }

  // Bistro.
  const bistroRev = (r: Omit<Bistro, "sale_date">) => n(r.cash) + n(r.card) + n(r.promptpay) + n(r.grab) + n(r.line_man);
  const bistroDays = new Set(bistro.map((r) => r.sale_date));
  const bistroMissing = finishedDays.filter((d) => !bistroDays.has(d));
  if (bistroMissing.length && bistro.length + prevBistro.length > 0) {
    flags.push({ level: "warn", text: `Holy Bistro: sales not logged for ${bistroMissing.length === 1 ? dayLabel(bistroMissing[0]) : `${bistroMissing.length} days`}` });
  }

  // Hostel.
  const bySource = new Map<string, number>();
  for (const s of stays) bySource.set(s.booking_source, (bySource.get(s.booking_source) ?? 0) + 1);

  return {
    period,
    shops,
    total: {
      revenue: shops.reduce((x, s) => x + s.revenue, 0),
      prevRevenue: shops.reduce((x, s) => x + s.prevRevenue, 0),
      expenses: expenses.reduce((x, e) => x + n(e.amount), 0),
      hours: Math.round(shops.reduce((x, s) => x + s.hours, 0) * 10) / 10,
    },
    expenses: {
      byCategory: [...byCat].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
      byPaidFrom: [...byPaid].map(([paidFrom, amount]) => ({ paidFrom, amount })).sort((a, b) => b.amount - a.amount),
      shared: expenses.filter((e) => !e.branch_id).reduce((x, e) => x + n(e.amount), 0),
      largest,
    },
    bistro: {
      revenue: bistro.reduce((x, r) => x + bistroRev(r), 0),
      prevRevenue: prevBistro.reduce((x, r) => x + bistroRev(r), 0),
      cash: bistro.reduce((x, r) => x + n(r.cash), 0),
      card: bistro.reduce((x, r) => x + n(r.card), 0),
      promptpay: bistro.reduce((x, r) => x + n(r.promptpay), 0),
      delivery: bistro.reduce((x, r) => x + n(r.grab) + n(r.line_man), 0),
      daysLogged: bistroDays.size,
    },
    hostel: {
      checkIns: stays.length,
      checkOuts: staysOutR.count ?? 0,
      inHouse: inHouseR.count ?? 0,
      bySource: [...bySource]
        .map(([source, count]) => ({ source: sourceLabel(source), count }))
        .sort((a, b) => b.count - a.count),
    },
    flags: flags.sort((a, b) => (a.level === b.level ? 0 : a.level === "bad" ? -1 : 1)),
  };
}

/** One-line push notification text for a finished report. */
export function reportHeadline(r: PeriodReport) {
  const change =
    r.total.prevRevenue > 0
      ? ` (${r.total.revenue >= r.total.prevRevenue ? "+" : "−"}${Math.round(Math.abs((r.total.revenue / r.total.prevRevenue - 1) * 100))}% vs ${r.period.prev.label})`
      : "";
  const bad = r.flags.filter((f) => f.level === "bad").length;
  const check = r.flags.length ? ` · ${r.flags.length} to check${bad ? ` (${bad} urgent)` : ""}` : " · nothing to check";
  return `Shop sales ${baht(r.total.revenue)}${change}${check}`;
}

export const REPORT_KIND_LABEL: Record<ReportKind, string> = {
  daily: "Daily report",
  weekly: "Weekly report",
  monthly: "Monthly report",
};

export { baht as fmtBaht };
