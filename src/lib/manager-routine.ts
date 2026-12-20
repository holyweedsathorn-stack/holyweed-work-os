import { addDays, bangkokToday, bangkokWeekStart } from "@/lib/types";

/**
 * The manager routine from the Branch Manager Action Plan (box 4): what a
 * manager checks every day, week and month, and where in the app it's done.
 * `href: null` = not in the app yet; the item is still ticked off by hand.
 */
export type Cadence = "daily" | "weekly" | "monthly";

export type RoutineItem = {
  key: string;
  cadence: Cadence;
  title: string;
  detail: string;
  href: string | null;
  linkLabel?: string;
};

export const ROUTINE: RoutineItem[] = [
  {
    key: "d-photos",
    cadence: "daily",
    title: "Check flagged checklist photos",
    detail: "Photos the AI rejected 3 times and staff sent anyway, and checklists not submitted.",
    href: "/checklists",
    linkLabel: "Shift checklists",
  },
  {
    key: "d-cash",
    cadence: "daily",
    title: "Check cash drawer counts against POS",
    detail: "Both shops: the staff end-of-day cash count vs Silom POS sales. Follow up any difference.",
    href: "/import",
    linkLabel: "Sales check",
  },
  {
    key: "d-lowstock",
    cadence: "daily",
    title: "Check low-stock alerts",
    detail: "Low-stock and received-items photos staff logged.",
    href: "/received-items",
    linkLabel: "Received items",
  },
  {
    key: "d-approvals",
    cadence: "daily",
    title: "Clear the approvals queue",
    detail: "Requests waiting on a manager.",
    href: "/approvals",
    linkLabel: "Approvals",
  },
  {
    key: "w-hours",
    cadence: "weekly",
    title: "Fix clock times and missed clock-outs",
    detail: "Shifts still open or far too long. Use Fix times with a reason.",
    href: "/hours",
    linkLabel: "Hours",
  },
  {
    key: "w-creative",
    cadence: "weekly",
    title: "Review creative KPI",
    detail: "Videos and content posted this week: on time, complete, quality.",
    href: "/marketing",
    linkLabel: "Marketing",
  },
  {
    key: "w-bank",
    cadence: "weekly",
    title: "Reconcile this week's bank transfers",
    detail: "Bank A (incoming) to Bank B (operations). Transfers are never revenue.",
    href: "/reconciliation",
    linkLabel: "Reconciliation",
  },
  {
    key: "w-inventory",
    cadence: "weekly",
    title: "Sign off inventory counts",
    detail: "Both shops. Not in the app yet: note the result below.",
    href: null,
  },
  {
    key: "m-ota",
    cadence: "monthly",
    title: "Reconcile OTA statements against Bank A",
    detail: "Booking.com, Agoda, Trip.com etc.: payouts received vs bookings, commissions.",
    href: "/hostel",
    linkLabel: "Hostel log",
  },
  {
    key: "m-pnl",
    cadence: "monthly",
    title: "Review branch P&L with the owner",
    detail: "Sathorn and Sukhumvit 22, from last month's report.",
    href: "/reports",
    linkLabel: "Reports",
  },
  {
    key: "m-kpi",
    cadence: "monthly",
    title: "Review staff KPI and incentives",
    detail: "Clock-in on time and checklists, per person.",
    href: "/checklists",
    linkLabel: "KPI",
  },
  {
    key: "m-shrink",
    cadence: "monthly",
    title: "Audit buds shrinkage and waste logs",
    detail: "Not in the app yet: note the result below.",
    href: null,
  },
];

export const CADENCE_LABEL: Record<Cadence, string> = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" };

/** The period an item is ticked for right now (Bangkok time). */
export function periodKey(cadence: Cadence, now: Date = new Date()): string {
  if (cadence === "daily") return bangkokToday(now);
  if (cadence === "weekly") return bangkokWeekStart(now);
  return bangkokToday(now).slice(0, 7);
}

/** Human label for the current period, e.g. "Sun 20 Dec", "Week of 14 Dec", "December 2026". */
export function periodLabel(cadence: Cadence, now: Date = new Date()): string {
  const key = periodKey(cadence, now);
  const d = new Date(`${cadence === "monthly" ? key + "-01" : key}T12:00:00+07:00`);
  if (cadence === "daily")
    return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Bangkok" });
  if (cadence === "weekly") {
    const end = new Date(`${addDays(key, 6)}T12:00:00+07:00`);
    const f = (x: Date) => x.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Bangkok" });
    return `${f(d)} – ${f(end)}`;
  }
  return d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "Asia/Bangkok" });
}
