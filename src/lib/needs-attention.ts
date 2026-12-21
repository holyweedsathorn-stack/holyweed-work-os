import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, bangkokToday, fmtTHB, type Branch } from "@/lib/types";
import { fmtDate } from "@/lib/dates";
import { SHOP_SALES_TOLERANCE } from "@/lib/shop-sales";
import { loadTodayChecklists } from "@/app/(app)/checklists/actions";
import { STOCK_COUNT_EVERY_DAYS } from "@/lib/stock";
import { DUE_SOON_DAYS, daysLeft } from "@/lib/compliance";

export type Attention = {
  tone: "critical" | "warning" | "info";
  title: string;
  lines: string[];
  href: string;
  cta: string;
};

/**
 * What a manager should act on today, worked out from the data the app
 * already has (it used to read an `alerts` table nothing ever wrote to).
 * Each item links to the page where it's fixed.
 */
export async function loadNeedsAttention(supabase: SupabaseClient, branches: Branch[], branch: string): Promise<Attention[]> {
  const today = bangkokToday();
  const yesterday = addDays(today, -1);
  const weekAgo = addDays(today, -7);
  const shops = branches.filter((b) => branch === "all" || b.slug === branch);
  const ids = shops.map((b) => b.id);
  const name = (id: string) => branches.find((b) => b.id === id)?.name ?? "—";
  if (ids.length === 0) return [];

  const [{ data: logs }, { data: silom }, { count: pending }, { data: lowStock }, { data: overdue }, checklists, { data: stockCounts }, { count: strainCount }, { data: compliance }] = await Promise.all([
    supabase
      .from("shop_sales_log")
      .select("branch_id, sale_date, cash, cash_counted")
      .in("branch_id", ids)
      .gte("sale_date", weekAgo)
      .lte("sale_date", yesterday),
    supabase.from("sales_daily").select("branch_id, sale_date").in("branch_id", ids).eq("sale_date", yesterday),
    supabase.from("approvals").select("id", { count: "exact", head: true }).eq("status", "pending"),
    supabase
      .from("received_items")
      .select("id, branch_id, note, created_at")
      .eq("type", "low_stock")
      .is("resolved_at", null)
      .gte("created_at", addDays(today, -14) + "T00:00:00+07:00")
      .order("created_at", { ascending: false })
      .limit(20),
    supabase
      .from("hostel_stays")
      .select("id, expected_checkout_date")
      .is("checked_out_at", null)
      .lt("expected_checkout_date", today)
      .limit(50),
    loadTodayChecklists(yesterday),
    supabase.from("stock_counts").select("branch_id, counted_on").in("branch_id", ids).order("counted_on", { ascending: false }).limit(20),
    supabase.from("stock_items").select("id", { count: "exact", head: true }).eq("active", true),
    supabase
      .from("compliance_items")
      .select("name, expires_on, branch_id, employee_id, employees(full_name)")
      .eq("archived", false)
      .lte("expires_on", addDays(today, DUE_SOON_DAYS))
      .order("expires_on"),
  ]);

  const out: Attention[] = [];

  // End-of-day sales not logged yesterday.
  const loggedYesterday = new Set((logs ?? []).filter((r) => r.sale_date === yesterday).map((r) => r.branch_id));
  const notLogged = ids.filter((id) => !loggedYesterday.has(id));
  if (notLogged.length) {
    out.push({
      tone: "warning",
      title: `End-of-day sales not done for ${fmtDate(yesterday)}`,
      lines: notLogged.map(name),
      href: "/shop",
      cta: "Check sales",
    });
  }

  // Drawer short against Silom's cash, last 7 days.
  const short = (logs ?? [])
    .map((r) => ({ ...r, diff: Number(r.cash_counted) - Number(r.cash) }))
    .filter((r) => r.diff < -SHOP_SALES_TOLERANCE)
    .sort((a, b) => b.sale_date.localeCompare(a.sale_date));
  if (short.length) {
    out.push({
      tone: "critical",
      title: `Cash short on ${short.length} day${short.length > 1 ? "s" : ""} this week`,
      lines: short.slice(0, 5).map((r) => `${name(r.branch_id)} · ${fmtDate(r.sale_date)} · short ${fmtTHB(-r.diff)}`),
      href: "/shop",
      cta: "See the cash count",
    });
  }

  // Silom import missing for yesterday.
  const imported = new Set((silom ?? []).map((r) => r.branch_id));
  const notImported = ids.filter((id) => !imported.has(id));
  if (notImported.length) {
    out.push({
      tone: "warning",
      title: `No Silom sales for ${fmtDate(yesterday)}`,
      lines: notImported.map(name),
      href: "/import",
      cta: "Import sales",
    });
  }

  // Shift checklists not done yesterday.
  if (!("error" in checklists)) {
    const missed = checklists.today
      .filter((b) => ids.includes(b.branchId))
      .flatMap((b) => b.shifts.filter((s) => s.missing.length > 0).map((s) => `${b.branchName} · ${s.code} shift · ${s.missing.join(", ")}`));
    if (missed.length) {
      out.push({
        tone: "warning",
        title: `Shift checklists missed on ${fmtDate(yesterday)}`,
        lines: missed.slice(0, 6),
        href: "/checklists",
        cta: "Open checklists",
      });
    }
  }

  // Weekly flower count overdue (only once strains are set up).
  if (strainCount) {
    const last = new Map<string, string>();
    for (const c of stockCounts ?? []) if (!last.has(c.branch_id)) last.set(c.branch_id, c.counted_on);
    const overdueShops = ids.filter((id) => !last.has(id) || (last.get(id) as string) <= addDays(today, -STOCK_COUNT_EVERY_DAYS));
    if (overdueShops.length) {
      out.push({
        tone: "warning",
        title: "Weekly flower stock count due",
        lines: overdueShops.map((id) => `${name(id)} · ${last.has(id) ? `last count ${fmtDate(last.get(id) as string)}` : "never counted"}`),
        href: "/stock",
        cta: "Open stock",
      });
    }
  }

  // Licences and permits expired or due within 30 days (migration 66).
  const due = ((compliance ?? []) as any[]).filter((c) => !c.branch_id || ids.includes(c.branch_id));
  if (due.length) {
    const expired = due.filter((c) => daysLeft(c.expires_on, today) < 0).length;
    out.push({
      tone: expired ? "critical" : "warning",
      title: expired ? `${expired} licence${expired > 1 ? "s" : ""} or permit${expired > 1 ? "s" : ""} expired` : `${due.length} licence${due.length > 1 ? "s" : ""} or permit${due.length > 1 ? "s" : ""} due for renewal`,
      lines: due.slice(0, 4).map((c) => {
        const d = daysLeft(c.expires_on, today);
        return `${c.name}${c.employees?.full_name ? ` (${c.employees.full_name})` : c.branch_id ? ` · ${name(c.branch_id)}` : ""} · ${d < 0 ? `expired ${fmtDate(c.expires_on)}` : `expires ${fmtDate(c.expires_on)}`}`;
      }),
      href: "/compliance",
      cta: "Open compliance",
    });
  }

  if (pending) {
    out.push({
      tone: "info",
      title: `${pending} request${pending > 1 ? "s" : ""} waiting for approval`,
      lines: [],
      href: "/approvals",
      cta: "Review",
    });
  }

  const low = (lowStock ?? []).filter((r) => !r.branch_id || ids.includes(r.branch_id));
  if (low.length) {
    out.push({
      tone: "warning",
      title: `${low.length} low-stock report${low.length > 1 ? "s" : ""} not handled`,
      lines: low.slice(0, 4).map((r) => `${r.branch_id ? name(r.branch_id) : "—"}${r.note ? ` · ${r.note}` : ""}`),
      href: "/received-items",
      cta: "See them",
    });
  }

  if (branch === "all" && (overdue ?? []).length) {
    const n = (overdue ?? []).length;
    out.push({
      tone: "info",
      title: `${n} hostel guest${n > 1 ? "s" : ""} past their checkout date`,
      lines: ["Check them out, or extend the stay."],
      href: "/hostel",
      cta: "Open hostel log",
    });
  }

  const order = { critical: 0, warning: 1, info: 2 };
  return out.sort((a, b) => order[a.tone] - order[b.tone]);
}
