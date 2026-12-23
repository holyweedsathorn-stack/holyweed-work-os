import type { SupabaseClient } from "@supabase/supabase-js";
import { daysBetween, CATEGORY_LABEL, type ResolvedRange } from "@/lib/range";
import { addDays, bangkokToday, type Branch } from "@/lib/types";
import { fetchAll } from "@/lib/fetch-all";
import { pickNonOverlappingWindows, skippedNote, type Window } from "@/lib/windows";
import type { KpiBranch, KpiData, KpiDay, KpiExpenseItem } from "@/components/ShopKpiCards";
import { hostelsFor, loadHostelRevenue } from "@/lib/hostel-revenue";

/**
 * Sales, profit and expenses for a date range and shop ("all" or a branch
 * slug): the headline numbers and every breakdown behind them. Shared by the
 * Overview and the Shop dashboard so both always show the same figures.
 */
export async function loadShopKpi(supabase: SupabaseClient, branch: string, range: ResolvedRange) {
  // The comparison window is the same length, immediately before this one.
  const span = daysBetween(range.from, range.to);
  const prevTo = addDays(range.from, -1);
  const prevFrom = addDays(prevTo, -(span - 1));

  const [
    { data: branches },
    { data: sales },
    { data: expenses },
    { data: productSales },
    { data: expenseEntries },
    hostelRev,
  ] =
    await Promise.all([
      supabase.from("branches").select("*").returns<Branch[]>(),
      // Paged: a long range is more than Supabase's 1,000 rows per request.
      fetchAll<any>((from, to) =>
        supabase
          .from("sales_daily")
          .select("*")
          .gte("sale_date", prevFrom)
          .lte("sale_date", range.to)
          .order("sale_date", { ascending: true })
          .order("id")
          .range(from, to)
      ),
      fetchAll<any>((from, to) =>
        supabase
          .from("expenses")
          .select("*")
          .gte("expense_date", prevFrom)
          .lte("expense_date", range.to)
          .order("id")
          .range(from, to)
      ),
      // Only product exports that overlap the range (they used to all be loaded).
      fetchAll<any>((from, to) =>
        supabase
          .from("product_sales")
          .select("*, product:products(name, category)")
          .lte("period_start", range.to)
          .or(`period_end.gte.${range.from},and(period_end.is.null,period_start.gte.${range.from})`)
          .order("id")
          .range(from, to)
      ),
      // The individual expenses behind the daily totals, for the Expenses details.
      fetchAll<any>((from, to) =>
        supabase
          .from("expense_entries")
          .select("id, branch_id, expense_date, category, amount, description, logged_by_name, business")
          .gte("expense_date", range.from)
          .lte("expense_date", range.to)
          .order("id")
          .range(from, to)
      ),
      // OTA commission on hostel rooms (from the PMS) comes off the gross
      // profit of the shop each hostel's money is rung through.
      Promise.all(hostelsFor(branch).map(async (h) => ({ h, r: await loadHostelRevenue(prevFrom, range.to, h.prop) }))),
    ]);

  const branchById = Object.fromEntries((branches ?? []).map((b) => [b.id, b]));
  const inBranch = (bid: string | null) =>
    branch === "all" || (bid ? branchById[bid]?.slug === branch : true);

  // ---------------------------------------------------------------- sales
  const bySlugDate = new Map<string, Record<string, number>>();
  const dailyRevenue = new Map<string, number>();
  let revenue = 0;
  let cost = 0;
  let grossProfit = 0;
  let haveProfit = false;
  let prevRevenue = 0;

  const scopeBranches = (branches ?? [])
    .filter((b) => branch === "all" || b.slug === branch)
    .sort((a, b) => a.name.localeCompare(b.name));
  const perBranch = new Map<string, KpiBranch>(
    scopeBranches.map((b) => [
      b.id,
      {
        slug: b.slug,
        name: b.name,
        revenue: 0,
        prevRevenue: 0,
        cost: 0,
        profit: null,
        bills: 0,
        expenses: 0,
        pay: { cash: 0, card: 0, promptpay: 0, delivery: 0 },
      },
    ])
  );
  const perDay = new Map<string, KpiDay>();
  const day = (date: string) => {
    let x = perDay.get(date);
    if (!x) {
      x = { date, byBranch: {}, revenue: 0, cost: 0, profit: null, bills: 0, expenses: 0 };
      perDay.set(date, x);
    }
    return x;
  };
  const payTotals = { cash: 0, card: 0, promptpay: 0, delivery: 0 };
  let grossSales: number | null = null;
  let discount: number | null = null;
  let prevCost = 0;
  let prevProfit: number | null = null;

  for (const row of sales ?? []) {
    const slug = branchById[row.branch_id]?.slug;
    if (!slug) continue;
    const inWindow = row.sale_date >= range.from && row.sale_date <= range.to;

    if (inWindow) {
      if (!bySlugDate.has(row.sale_date)) bySlugDate.set(row.sale_date, {});
      bySlugDate.get(row.sale_date)![slug] = Number(row.revenue) || 0;
    }

    if (!inBranch(row.branch_id)) continue;

    if (inWindow) {
      const rev = Number(row.revenue) || 0;
      revenue += rev;
      cost += Number(row.cost) || 0;
      dailyRevenue.set(row.sale_date, (dailyRevenue.get(row.sale_date) ?? 0) + rev);
      if (row.profit != null) {
        grossProfit += Number(row.profit) || 0;
        haveProfit = true;
      }

      const rowCost = Number(row.cost) || 0;
      const bills = Number(row.bill_count) || 0;
      const b = perBranch.get(row.branch_id);
      if (b) {
        b.revenue += rev;
        b.cost += rowCost;
        b.bills += bills;
        if (row.profit != null) b.profit = (b.profit ?? 0) + (Number(row.profit) || 0);
      }
      const dd = day(row.sale_date);
      dd.byBranch[slug] = (dd.byBranch[slug] ?? 0) + rev;
      dd.revenue += rev;
      dd.cost += rowCost;
      dd.bills += bills;
      if (row.profit != null) dd.profit = (dd.profit ?? 0) + (Number(row.profit) || 0);
      for (const k of Object.keys(payTotals) as (keyof typeof payTotals)[]) {
        payTotals[k] += Number(row[k]) || 0;
        if (b?.pay) b.pay[k] += Number(row[k]) || 0;
      }
      if (row.gross_sales != null) grossSales = (grossSales ?? 0) + (Number(row.gross_sales) || 0);
      if (row.discount != null) discount = (discount ?? 0) + (Number(row.discount) || 0);
    } else if (row.sale_date >= prevFrom && row.sale_date <= prevTo) {
      prevRevenue += Number(row.revenue) || 0;
      prevCost += Number(row.cost) || 0;
      if (row.profit != null) prevProfit = (prevProfit ?? 0) + (Number(row.profit) || 0);
      const b = perBranch.get(row.branch_id);
      if (b) b.prevRevenue += Number(row.revenue) || 0;
    }
  }

  // ---------------------------------------------------------------- hostel
  // Every hostel payment is rung through its shop's Silom (Sathorn, and
  // Sukhumvit 22 for the s22 hostel), so room revenue is already in shop
  // sales. The PMS only adds what Silom can't know: the OTA commission, taken
  // off that shop as a cost (by night stayed). The room figures are kept for
  // the note under the cards.
  let hostel: KpiData["hostel"] = null;
  const hostelErrors: string[] = [];
  for (const { h, r } of hostelRev) {
    if (!r.ok) {
      hostelErrors.push(`${h.name}: ${r.error}`);
      continue;
    }
    const shopId = Object.keys(branchById).find((id) => branchById[id]?.slug === h.branchSlug);
    const sb = shopId ? perBranch.get(shopId) : undefined;
    hostel ??= { revenue: 0, comm: 0, net: 0, nights: 0, error: null };
    const one = { name: h.name, branchSlug: h.branchSlug, revenue: 0, comm: 0, net: 0, nights: 0 };
    (hostel.byHostel ??= []).push(one);
    for (const d of r.data.days) {
      if (d.date >= range.from && d.date <= range.to) {
        cost += d.comm;
        grossProfit -= d.comm;
        if (sb) {
          sb.cost += d.comm;
          if (sb.profit != null) sb.profit -= d.comm;
        }
        hostel.revenue += d.roomRev + d.extras - d.discounts;
        one.revenue += d.roomRev + d.extras - d.discounts;
        one.comm += d.comm;
        one.net += d.net;
        one.nights += d.sold;
        hostel.comm += d.comm;
        hostel.net += d.net;
        hostel.nights += d.sold;
        const dd = day(d.date);
        dd.cost += d.comm;
        if (dd.profit !== null) dd.profit -= d.comm;
      } else if (d.date >= prevFrom && d.date <= prevTo) {
        prevCost += d.comm;
        if (prevProfit !== null) prevProfit -= d.comm;
      }
    }
  }
  if (hostelErrors.length) {
    hostel ??= { revenue: 0, comm: 0, net: 0, nights: 0, error: null };
    hostel.error = hostelErrors.join("; ");
  }

  const revDelta = prevRevenue ? ((revenue - prevRevenue) / prevRevenue) * 100 : null;

  // ------------------------------------------------------------- expenses
  const allScopedExpenses = (expenses ?? []).filter(
    (e: any) => e.expense_date && inBranch(e.branch_id)
  );
  const scopedExpenses = allScopedExpenses.filter((e: any) => e.expense_date >= range.from);
  const prevExpenseTotal = allScopedExpenses
    .filter((e: any) => e.expense_date < range.from)
    .reduce((t: number, e: any) => t + (Number(e.amount) || 0), 0);
  const expenseTotals = new Map<string, number>();
  const dailyExpense = new Map<string, number>();

  for (const e of scopedExpenses as any[]) {
    const label = CATEGORY_LABEL[e.category] ?? e.category;
    const amt = Number(e.amount) || 0;
    expenseTotals.set(label, (expenseTotals.get(label) ?? 0) + amt);
    dailyExpense.set(e.expense_date, (dailyExpense.get(e.expense_date) ?? 0) + amt);
    const b = perBranch.get(e.branch_id);
    if (b) b.expenses += amt;
    day(e.expense_date).expenses += amt;
  }

  // Each expense line: the staff/sheet log for days it covers, plus any
  // imported expense rows (which aren't itemised anywhere else).
  const shareOfShared = 1 / Math.max(1, (branches ?? []).length);
  const expenseItems: KpiExpenseItem[] = [];
  for (const e of (expenseEntries ?? []) as any[]) {
    const shared = !e.branch_id;
    if (!shared && !inBranch(e.branch_id)) continue;
    const share = shared && branch !== "all";
    expenseItems.push({
      date: e.expense_date,
      shop: shared ? "Shared" : (branchById[e.branch_id]?.name ?? "—"),
      category: CATEGORY_LABEL[e.category] ?? e.category,
      description: (e.description ?? "") + (share ? " (this shop's share)" : ""),
      amount: (Number(e.amount) || 0) * (share ? shareOfShared : 1),
      by: e.logged_by_name ?? "",
      business: e.business ?? null,
    });
  }
  for (const e of scopedExpenses as any[]) {
    if (e.source === "log") continue;
    expenseItems.push({
      date: e.expense_date,
      shop: e.branch_id ? (branchById[e.branch_id]?.name ?? "—") : "Shared",
      category: CATEGORY_LABEL[e.category] ?? e.category,
      description: e.description ?? "",
      amount: Number(e.amount) || 0,
      by: e.source === "manual" ? "Entered" : "Imported",
    });
  }

  const expenseTotal = [...expenseTotals.values()].reduce((s, v) => s + v, 0);
  const expenseRows = [...expenseTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label, value], i) => ({
      label,
      value,
      color: i === 0 ? "var(--accent)" : i === 1 ? "var(--accent2)" : "var(--ink-muted)",
    }));

  const netAfterExpenses = (haveProfit ? grossProfit : revenue - cost) - expenseTotal;

  // ------------------------------------------------------------- products
  // Product rows cover the period of their export, so include any that overlap.
  const overlapping = (productSales ?? []).filter(
    (p: any) =>
      p.period_start &&
      p.period_start <= range.to &&
      (p.period_end ?? p.period_start) >= range.from &&
      inBranch(p.branch_id)
  );
  // Those exports overlap each other — the same August can appear in three
  // separate imports. Count each stretch of time once, preferring the newest.
  const windowsByKey = new Map<string, Window>();
  for (const p of overlapping as any[]) {
    const key = `${p.branch_id}|${p.period_start}|${p.period_end}`;
    const seen = windowsByKey.get(key);
    const importedAt = p.imported_at ?? "";
    if (!seen || importedAt > seen.importedAt) {
      windowsByKey.set(key, {
        key,
        start: p.period_start,
        end: p.period_end ?? p.period_start,
        importedAt,
      });
    }
  }
  const allWindows = [...windowsByKey.values()];
  const useWindows = pickNonOverlappingWindows(allWindows);
  const useKeys = new Set(useWindows.map((w) => w.key));
  const duplicateNote = skippedNote(allWindows);

  const counted = (overlapping as any[]).filter((p) =>
    useKeys.has(`${p.branch_id}|${p.period_start}|${p.period_end}`)
  );

  const productPeriods = [
    ...new Set(counted.map((p: any) => `${p.period_start} → ${p.period_end}`)),
  ];

  const productTotals = new Map<string, number>();
  for (const p of counted) {
    const name = p.product?.name ?? "Product";
    productTotals.set(name, (productTotals.get(name) ?? 0) + Number(p.revenue || 0));
  }
  const productDetail = new Map<string, { name: string; revenue: number; profit: number | null; units: number }>();
  for (const p of counted as any[]) {
    const name = p.product?.name ?? "Product";
    const x = productDetail.get(name) ?? { name, revenue: 0, profit: null, units: 0 };
    x.revenue += Number(p.revenue || 0);
    x.units += Number(p.units || 0);
    if (p.profit != null) x.profit = (x.profit ?? 0) + Number(p.profit || 0);
    productDetail.set(name, x);
  }
  const productRows = [...productTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([label, value], i) => ({
      label,
      value,
      color: i < 2 ? "var(--accent)" : "var(--ink-muted)",
    }));


  const kpi: KpiData = {
    span,
    from: range.from,
    to: range.to,
    today: bangkokToday(),
    prevExpenseTotal,
    prevGross: prevProfit ?? prevRevenue - prevCost,
    revenue,
    prevRevenue,
    revDelta,
    haveProfit,
    grossProfit,
    cost,
    expenseTotal,
    net: netAfterExpenses,
    grossSales,
    discount,
    payments: [
      { label: "Cash", value: payTotals.cash },
      { label: "Card", value: payTotals.card },
      { label: "PromptPay", value: payTotals.promptpay },
      { label: "Delivery", value: payTotals.delivery },
    ].filter((p) => p.value > 0),
    branches: [...perBranch.values()],
    days: [...perDay.values()].sort((a, b) => a.date.localeCompare(b.date)),
    products: [...productDetail.values()],
    productNote:
      productPeriods.length > 0
        ? `Covers the imported period${productPeriods.length > 1 ? "s" : ""} ${productPeriods.join(", ")}, not exactly the dates above. ${duplicateNote ?? ""}`.trim()
        : null,
    expenseCats: expenseRows.map(({ label, value }) => ({ label, value })),
    expenseItems,
    hostel,
  };

  return {
    kpi,
    branches: (branches ?? []) as Branch[],
    bySlugDate,
    dailyRevenue,
    dailyExpense,
    expenseRows,
    productRows,
    productPeriods,
    duplicateNote,
  };
}
