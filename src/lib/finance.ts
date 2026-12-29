import { fmtDate } from "@/lib/dates";
import { fmtTHB } from "@/lib/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadShopKpi } from "@/lib/shop-kpi";
import { loadMonthReport } from "@/lib/report-load";
import { CARD_FEE_RATE, cardFeeOn, daysInMonth } from "@/lib/report";
import { addDays, bangkokToday } from "@/lib/types";
import type { ResolvedRange } from "@/lib/range";
import { hostelsFor } from "@/lib/hostel-revenue";
import { pmsReceivables } from "@/lib/pms";

/**
 * Everything the Finance tab shows, for one date range and shop ("all" or a
 * branch slug). Built from the figures the rest of the app already uses, so
 * the numbers here match the Shop dashboard and the Monthly report:
 *
 *   Profit    sales and gross profit (Silom / staff logs, OTA commission off),
 *             minus the card machine fee, minus day-to-day expenses, minus the month's salaries, rent and
 *             utilities spread evenly over its days (the Monthly report's
 *             figures, so a part of a month gets its share).
 *   Expenses  the same costs, by category and by shop, per day.
 *   Cash      the bank account(s) from the uploaded statements, takings by
 *             payment type, the staff's money-bag logs and the currency desk.
 *   Pending   hostel money not received yet, from the PMS: OTA payouts and
 *             guests' unpaid balances.
 */

/** One row behind a category: a person, a shop's bill, an expense. */
export type DetailLine = { label: string; sub?: string; amount: number };
export type OverheadLine = { label: string; amount: number; note?: string; details: DetailLine[] };

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Every "YYYY-MM" the range touches, with how many of its days are in the range. */
function monthsIn(from: string, to: string) {
  const out: { month: string; days: number; daysInMonth: number }[] = [];
  let d = from.slice(0, 7) + "-01";
  while (d <= to) {
    const month = d.slice(0, 7);
    const dim = daysInMonth(month);
    const start = from > d ? from : d;
    const endOfMonth = `${month}-${String(dim).padStart(2, "0")}`;
    const end = to < endOfMonth ? to : endOfMonth;
    const days = Math.round((Date.parse(end) - Date.parse(start)) / 864e5) + 1;
    if (days > 0) out.push({ month, days, daysInMonth: dim });
    d = addDays(endOfMonth, 1);
  }
  return out;
}

/** `admin` reads the bank, currency and money-bag tables: call this only after requireManager(). */
export async function loadFinance(supabase: SupabaseClient, admin: SupabaseClient, orgId: string, branch: string, range: ResolvedRange) {
  const shopKpi = await loadShopKpi(supabase, branch, range);
  const { kpi, branches } = shopKpi;
  const scope = branches.filter((b) => branch === "all" || b.slug === branch);
  const scopeNames = new Set(scope.map((b) => b.name));
  const scopeIds = new Set(scope.map((b) => b.id));

  // ------------------------------------------------ salaries, rent, utilities
  // From the Monthly report of each month in the range, its share by days.
  const months = monthsIn(range.from, range.to);
  const reports = await Promise.all(months.map((m) => loadMonthReport(m.month, { withOta: false }).catch(() => null)));
  let payroll = 0;
  let fixed = 0;
  let bistro = 0;
  const fixedByCat = new Map<string, number>();
  // What's behind each total, summed over the months in the range.
  const people = new Map<
    string,
    { name: string; branch: string; base: number; incentive: number; total: number; carried: boolean; fullBase: number[]; fullIncentive: number }
  >();
  const fixedRows = new Map<string, { cat: string; branch: string; share: number; full: number[]; carried: boolean }>();
  const bistroRows = new Map<string, { share: number; full: number[]; carried: boolean }>();
  const shareNote = (full: number[], months: number, partial: string) =>
    months === 1 ? `${fmtTHB(full[0])} a month${partial}` : `${months} months, ${full.map(fmtTHB).join(" + ")}`;
  let partialNote = "";
  const missing: string[] = [];
  /** Months whose salaries / rent were copied from the month before (not entered yet). */
  const estimated: string[] = [];
  months.forEach((m, i) => {
    const rep = reports[i]?.report;
    if (!rep) return;
    // Salaries, rent and utilities count in full for every month the dates
    // touch, as entered on the Monthly report (not split by days).
    const share = 1;
    for (const p of rep.payroll) {
      if (branch !== "all" && !scopeNames.has(p.branchName)) continue;
      const cur = people.get(p.employeeId) ?? {
        name: p.name,
        branch: p.branchName,
        base: 0,
        incentive: 0,
        total: 0,
        carried: false,
        fullBase: [],
        fullIncentive: 0,
      };
      cur.fullBase.push(p.base);
      cur.fullIncentive += p.incentive;
      cur.base += p.base * share;
      cur.incentive += p.incentive * share;
      cur.total += p.total * share;
      cur.carried ||= p.carried;
      people.set(p.employeeId, cur);
    }
    for (const f of rep.fixedCosts) {
      if (branch !== "all" && !scopeIds.has(f.branchId)) continue;
      if (!f.amount) continue;
      const k = `${f.category}|${f.branchName}`;
      const cur = fixedRows.get(k) ?? { cat: f.category, branch: f.branchName, share: 0, full: [], carried: false };
      cur.share += f.amount * share;
      cur.full.push(f.amount);
      cur.carried ||= f.carried;
      fixedRows.set(k, cur);
    }
    if (branch === "all" || branch === "sathorn") {
      for (const c of rep.bistroCostsLines) {
        if (!c.amount) continue;
        const cur = bistroRows.get(c.category) ?? { share: 0, full: [], carried: false };
        cur.share += c.amount * share;
        cur.full.push(c.amount);
        cur.carried ||= c.carried;
        bistroRows.set(c.category, cur);
      }
    }
    const pay = rep.payroll.filter((p) => branch === "all" || scopeNames.has(p.branchName)).reduce((s, p) => s + p.total, 0);
    payroll += pay * share;
    for (const f of rep.fixedCosts) {
      if (branch !== "all" && !scopeIds.has(f.branchId)) continue;
      fixed += f.amount * share;
      fixedByCat.set(f.category, (fixedByCat.get(f.category) ?? 0) + f.amount * share);
    }
    if (branch === "all" || branch === "sathorn") bistro += rep.bistroCostsTotal * share;
    if (pay === 0) missing.push(`salaries for ${rep.monthLabel}`);
    if (rep.fixedCostsTotal === 0) missing.push(`rent & utilities for ${rep.monthLabel}`);
    if (rep.payroll.some((p) => p.carried) || rep.fixedCosts.some((c) => c.carried)) {
      estimated.push(rep.monthLabel);
    }
  });

  // Salary advances are part of the salaries above (paid early from the till), not an extra cost.
  const advancesInExpenses = kpi.expenseCats.find((c) => c.label === "Salary advances")?.value ?? 0;
  const dayToDay = kpi.expenseTotal - advancesInExpenses;
  const overheads = payroll + fixed + bistro;
  const gross = kpi.haveProfit ? kpi.grossProfit : kpi.revenue - kpi.cost;
  // The bank keeps this out of each card payout; Silom shows the full sale.
  const cardFees = cardFeeOn(kpi.branches.reduce((t, b) => t + (b.pay?.card ?? 0), 0));
  const net = gross - dayToDay - overheads - cardFees;

  const FIXED_LABEL: Record<string, string> = {
    rent: "Rent",
    electricity: "Electricity",
    water: "Water",
    internet: "Internet",
    other: "Other fixed costs",
  };
  const copied = (c: boolean) => (c ? " · copied from last month" : "");
  const byAmount = (a: DetailLine, b: DetailLine) => b.amount - a.amount;
  const payrollDetails: DetailLine[] = [...people.values()]
    .filter((p) => p.total > 0)
    .map((p) => ({
      label: p.name,
      sub: [
        p.branch,
        `salary ${shareNote(p.fullBase, p.fullBase.length, partialNote)}`,
        p.fullIncentive > 0 ? `incentive ${fmtTHB(p.fullIncentive)}` : p.carried ? "incentive not entered yet" : null,
        p.carried ? "salary copied from last month" : null,
      ]
        .filter(Boolean)
        .join(" · "),
      amount: r2(p.total),
    }))
    .sort(byAmount);
  const fixedDetails = (cat: string): DetailLine[] =>
    [...fixedRows.values()]
      .filter((r) => r.cat === cat)
      .map((r) => ({ label: r.branch, sub: shareNote(r.full, r.full.length, partialNote) + copied(r.carried), amount: r2(r.share) }))
      .sort(byAmount);
  const BISTRO_LABEL: Record<string, string> = { rent: "Rent", electricity: "Electricity" };
  const overheadLines: OverheadLine[] = [
    { label: "Salaries & incentives", amount: r2(payroll), details: payrollDetails },
    ...[...fixedByCat.entries()].map(([c, v]) => ({
      label: FIXED_LABEL[c] ?? c[0].toUpperCase() + c.slice(1),
      amount: r2(v),
      details: fixedDetails(c),
    })),
    ...(bistro > 0
      ? [
          {
            label: "Holy Bistro rent & electricity",
            amount: r2(bistro),
            details: [...bistroRows.entries()]
              .map(([c, r]) => ({ label: BISTRO_LABEL[c] ?? c, sub: shareNote(r.full, r.full.length, partialNote) + copied(r.carried), amount: r2(r.share) }))
              .sort(byAmount),
          },
        ]
      : []),
    {
      label: "Card machine fees",
      amount: cardFees,
      details: kpi.branches
        .filter((b) => (b.pay?.card ?? 0) > 0)
        .map((b) => ({ label: b.name, sub: `${(CARD_FEE_RATE * 100).toFixed(1)}% of ${fmtTHB(b.pay!.card)} card sales`, amount: cardFeeOn(b.pay!.card) })),
    },
  ].filter((l) => l.amount > 0);

  // ------------------------------------------------------------ sales mix
  // Hostel money is rung through its shop's Silom, so each shop's own sales
  // are its Silom sales less its hostel's room revenue (from the PMS, by night
  // stayed). Holy Bistro doesn't go through Silom: its staff log its sales.
  const withBistro = branch === "all" || branch === "sathorn";
  const { data: bistroRows2 } = withBistro
    ? await admin
        .from("bistro_sales_daily")
        .select("sale_date, cash, card, promptpay, grab, line_man")
        .eq("org_id", orgId)
        .gte("sale_date", range.from)
        .lte("sale_date", range.to)
    : { data: [] as any[] };
  const num = (v: unknown) => Number(v ?? 0) || 0;
  const bistroSales = (bistroRows2 ?? []).reduce(
    (s: number, r: any) => s + num(r.cash) + num(r.card) + num(r.promptpay) + num(r.grab) + num(r.line_man),
    0,
  );
  const rangeDays = Math.round((Date.parse(range.to) - Date.parse(range.from)) / 864e5) + 1;
  const loggedDays = Math.min(rangeDays, new Set((bistroRows2 ?? []).map((r: any) => r.sale_date)).size);
  type MixFact = { label: string; value: string; sub?: string };
  type MixRow = {
    key: string;
    label: string;
    amount: number;
    note?: string;
    kind: "shop" | "hostel" | "bistro";
    facts: MixFact[];
    href: string;
    hrefLabel: string;
  };
  const money = (v: number) => (v < 0 ? `−${fmtTHB(-v)}` : fmtTHB(v));
  const share = (part: number, whole: number) => (whole > 0 ? ` · ${((part / whole) * 100).toFixed(0)}%` : "");
  const mix: MixRow[] = [];
  for (const b of kpi.branches) {
    const hs = (kpi.hostel?.byHostel ?? []).filter((h) => h.branchSlug === b.slug);
    const hostelRev = hs.reduce((t, h) => t + h.revenue, 0);
    const shopOnly = Math.max(0, b.revenue - hostelRev);
    const daysSold = [...shopKpi.bySlugDate.entries()].filter(([, v]) => (v[b.slug] ?? 0) > 0);
    const best = daysSold.sort((x, y) => (y[1][b.slug] ?? 0) - (x[1][b.slug] ?? 0))[0];
    const change = b.prevRevenue > 0 ? ((b.revenue - b.prevRevenue) / b.prevRevenue) * 100 : null;
    const facts: MixFact[] = [
      { label: "Silom sales", value: fmtTHB(b.revenue), sub: "everything rung through this shop's till" },
      ...(hostelRev > 0 ? [{ label: "Less hostel rooms", value: money(-hostelRev), sub: hs.map((h) => h.name).join(", ") }] : []),
      { label: "Shop's own sales", value: fmtTHB(shopOnly) },
      { label: "Bills", value: b.bills.toLocaleString("en-US"), sub: b.bills ? `average bill ${fmtTHB(b.revenue / b.bills)}` : undefined },
      {
        label: "Average per day",
        value: fmtTHB(daysSold.length ? b.revenue / daysSold.length : 0),
        sub: `${daysSold.length} days with sales`,
      },
      ...(best ? [{ label: "Best day", value: fmtTHB(best[1][b.slug] ?? 0), sub: fmtDate(best[0]) }] : []),
      ...(change != null
        ? [{ label: "vs the period before", value: `${change >= 0 ? "+" : "−"}${Math.abs(change).toFixed(1)}%`, sub: `was ${fmtTHB(b.prevRevenue)}` }]
        : []),
      ...(b.pay
        ? ([
            ["cash", b.pay.cash],
            ["card", b.pay.card],
            ["PromptPay / transfer", b.pay.promptpay],
            ["delivery apps", b.pay.delivery],
          ] as [string, number][])
            .filter(([, v]) => v > 0)
            .map(([l, v]) => ({ label: `Paid by ${l}`, value: fmtTHB(v), sub: share(v, b.revenue).slice(3) + " of Silom sales" }))
        : []),
    ];
    mix.push({
      key: `shop-${b.slug}`,
      label: `${b.name} shop`,
      amount: r2(shopOnly),
      kind: "shop",
      facts,
      href: `/shop?branch=${b.slug}`,
      hrefLabel: "Shop dashboard",
    });
    for (const h of hs) {
      mix.push({
        key: `hostel-${h.branchSlug}`,
        label: h.name,
        amount: r2(h.revenue),
        kind: "hostel",
        facts: [
          { label: "Room revenue", value: fmtTHB(h.revenue), sub: "rooms, extras less discounts, by night stayed" },
          { label: "Nights sold", value: h.nights.toLocaleString("en-US") },
          { label: "Average per night", value: fmtTHB(h.nights ? h.revenue / h.nights : 0) },
          { label: "OTA commission", value: money(-h.comm), sub: h.revenue ? `${((h.comm / h.revenue) * 100).toFixed(1)}% of room revenue` : undefined },
          { label: "After commission", value: fmtTHB(h.net) },
        ],
        href: `/hostel-dashboard?branch=${h.branchSlug}`,
        hrefLabel: "Hostel dashboard",
      });
    }
  }
  if (withBistro) {
    const sum = (k: string) => (bistroRows2 ?? []).reduce((t: number, r: any) => t + num(r[k]), 0);
    const logged = new Set((bistroRows2 ?? []).map((r: any) => r.sale_date as string));
    const notLogged: string[] = [];
    for (let d = range.from; d <= range.to && d < bangkokToday(); d = addDays(d, 1)) if (!logged.has(d)) notLogged.push(d);
    mix.push({
      key: "bistro",
      label: "Holy Bistro",
      amount: r2(bistroSales),
      kind: "bistro",
      note: `${loggedDays} of ${rangeDays} days logged by staff`,
      facts: [
        ...([
          ["Cash", "cash"],
          ["Card", "card"],
          ["PromptPay", "promptpay"],
          ["Grab", "grab"],
          ["LINE MAN", "line_man"],
        ] as [string, string][]).map(([l, k]) => ({ label: l, value: fmtTHB(sum(k)), sub: share(sum(k), bistroSales).slice(3) || undefined })),
        { label: "Average per logged day", value: fmtTHB(loggedDays ? bistroSales / loggedDays : 0) },
        ...(notLogged.length
          ? [
              {
                label: "Days not logged",
                value: String(notLogged.length),
                sub: notLogged.length > 6 ? `latest: ${notLogged.slice(-6).map(fmtDate).join(", ")}` : notLogged.map(fmtDate).join(", "),
              },
            ]
          : []),
      ],
      href: "/reconciliation",
      hrefLabel: "Bank reconciliation",
    });
  }
  const salesMix = {
    total: r2(mix.reduce((t, m) => t + m.amount, 0)),
    rows: mix,
    hostelError: kpi.hostel?.error ?? null,
  };

  // ------------------------------------------------- profit by business
  // The shop pays its branch's salaries, rent, utilities and any expense not
  // logged for one business. A hostel carries its OTA commission and the
  // expenses logged for it. Holy Bistro carries its own rent and electricity. What belongs to no one
  // branch (management salaries, shared expenses) is its own row, so the rows
  // add up to the whole business.
  type UnitFact = { label: string; value: string; sub?: string };
  type Unit = {
    key: string;
    label: string;
    kind: "shop" | "hostel" | "bistro" | "shared";
    sales: number;
    gross: number;
    costs: number;
    net: number;
    facts: UnitFact[];
  };
  const advancesByShop = new Map<string, number>();
  // Expenses logged for one business go to it; the rest are the shop's.
  const taggedExp = new Map<string, number>();
  const tagKey = (shop: string, business: string) => `${shop}|${business}`;
  for (const x of kpi.expenseItems) {
    if (x.category === "Salary advances") {
      advancesByShop.set(x.shop, (advancesByShop.get(x.shop) ?? 0) + x.amount);
      continue;
    }
    if (x.business) taggedExp.set(tagKey(x.shop, x.business), (taggedExp.get(tagKey(x.shop, x.business)) ?? 0) + x.amount);
  }
  const taggedFor = (shop: string, business: string) => taggedExp.get(tagKey(shop, business)) ?? 0;
  // Each person's salary counts for the business they work for (Team page).
  const { data: empRows } = await admin.from("employees").select("id, works_for").eq("org_id", orgId);
  const worksFor = new Map(((empRows ?? []) as { id: string; works_for: string | null }[]).map((e) => [e.id, e.works_for ?? "shop"]));
  const payrollByBranch = new Map<string, number>();
  const payrollFor = new Map<string, number>(); // "branch|hostel" and "bistro"
  const bistroStaff: string[] = [];
  for (const [id, p] of people) {
    const wf = worksFor.get(id) ?? "shop";
    const hasHostel = (kpi.hostel?.byHostel ?? []).some((h) => kpi.branches.find((b) => b.slug === h.branchSlug)?.name === p.branch);
    if (wf === "bistro" && withBistro) {
      payrollFor.set("bistro", (payrollFor.get("bistro") ?? 0) + p.total);
      bistroStaff.push(p.name);
    } else if (wf === "hostel" && hasHostel) {
      payrollFor.set(`${p.branch}|hostel`, (payrollFor.get(`${p.branch}|hostel`) ?? 0) + p.total);
    } else {
      payrollByBranch.set(p.branch, (payrollByBranch.get(p.branch) ?? 0) + p.total);
    }
  }
  const fixedByBranch = new Map<string, number>();
  for (const r of fixedRows.values()) fixedByBranch.set(r.branch, (fixedByBranch.get(r.branch) ?? 0) + r.share);

  const units: Unit[] = [];
  let allocated = 0;
  let bistroOwnExp = 0;
  const neg = (v: number) => (v ? `−${fmtTHB(v)}` : fmtTHB(0));
  for (const b of kpi.branches) {
    const hs = (kpi.hostel?.byHostel ?? []).filter((h) => h.branchSlug === b.slug);
    const hostelRev = hs.reduce((t, h) => t + h.revenue, 0);
    const hostelComm = hs.reduce((t, h) => t + h.comm, 0);
    const shopSales = Math.max(0, b.revenue - hostelRev);
    const branchSales = shopSales + hostelRev;
    const dtdAll = Math.max(0, b.expenses - (advancesByShop.get(b.name) ?? 0));
    const tagShop = taggedFor(b.name, "shop");
    const tagHostel = taggedFor(b.name, "hostel");
    const tagBistro = withBistro ? taggedFor(b.name, "bistro") : 0;
    bistroOwnExp += tagBistro;
    // What's left untagged is paid by the shop.
    const dtd = Math.max(0, dtdAll - tagShop - tagHostel - tagBistro);
    const pay = payrollByBranch.get(b.name) ?? 0;
    const hostelPay = payrollFor.get(`${b.name}|hostel`) ?? 0;
    const fix = fixedByBranch.get(b.name) ?? 0;
    const branchCosts = dtd + tagShop + tagHostel + pay + hostelPay + fix;
    allocated += branchCosts;
    const parts: { key: string; label: string; kind: "shop" | "hostel"; sales: number; gross: number; goods: number; goodsLabel: string }[] = [];
    // Silom's profit counts room money as profit (rooms have no stock cost) and
    // already has the OTA commission taken off, so the shop's own gross is
    // Silom gross + commission − room money.
    const silomGross = b.profit ?? b.revenue - b.cost;
    const shopGross = silomGross + hostelComm - hostelRev;
    parts.push({ key: `shop-${b.slug}`, label: `${b.name} shop`, kind: "shop", sales: shopSales, gross: shopGross, goods: shopSales - shopGross, goodsLabel: "Cost of goods" });
    for (const h of hs) {
      parts.push({ key: `hostel-${h.branchSlug}`, label: h.name, kind: "hostel", sales: h.revenue, gross: h.revenue - h.comm, goods: h.comm, goodsLabel: "OTA commission" });
    }
    for (const u of parts) {
      // The shop pays the branch's salaries, rent, utilities and any expense not
      // logged for one business; a hostel carries only what was logged for it.
      const w = u.kind === "shop" ? 1 : 0;
      const own = u.kind === "shop" ? tagShop : tagHostel;
      // Hostel staff (if any) are paid as the hostel's own; split between hostels of one branch by sales.
      const hostels = parts.filter((x) => x.kind === "hostel");
      const hostelShare = hostels.length > 1 ? u.sales / Math.max(1, hostels.reduce((t, x) => t + x.sales, 0)) : 1;
      const c = { own, dtd: dtd * w, pay: u.kind === "hostel" ? hostelPay * hostelShare : pay * w, fix: fix * w };
      const cardFee = u.kind === "shop" ? cardFeeOn(b.pay?.card ?? 0) : 0;
      const costs = c.own + c.dtd + c.pay + c.fix + cardFee;
      const net = u.gross - costs;
      units.push({
        key: u.key,
        label: u.label,
        kind: u.kind,
        sales: r2(u.sales),
        gross: r2(u.gross),
        costs: r2(costs),
        net: r2(net),
        facts: [
          { label: "Sales", value: fmtTHB(u.sales) },
          { label: u.goodsLabel, value: neg(u.goods) },
          { label: "Gross profit", value: fmtTHB(u.gross), sub: u.sales ? `${((u.gross / u.sales) * 100).toFixed(1)}% of sales` : undefined },
          { label: "Its own expenses", value: neg(c.own), sub: `logged for ${u.label}` },
          ...(u.kind === "shop"
            ? [
                { label: "Other day-to-day expenses", value: neg(c.dtd), sub: `${b.name}'s expenses not logged for one business` },
                { label: "Salaries & incentives", value: neg(c.pay), sub: `${b.name}'s shop staff (Team page: works for Shop)` },
                { label: "Rent & utilities", value: neg(c.fix), sub: `${b.name}'s, from the Monthly report` },
                ...(cardFee > 0
                  ? [{ label: "Card machine fees", value: neg(cardFee), sub: `${(CARD_FEE_RATE * 100).toFixed(1)}% of ${fmtTHB(b.pay!.card)} card sales` }]
                  : []),
              ]
            : [
                ...(c.pay > 0 ? [{ label: "Hostel staff salaries", value: neg(c.pay), sub: "team members set to work for the hostel" }] : []),
                { label: c.pay > 0 ? "Rent & utilities" : "Salaries, rent & utilities", value: fmtTHB(0), sub: `paid by ${b.name} shop` },
              ]),
          { label: "Net profit", value: net < 0 ? neg(-net) : fmtTHB(net), sub: u.sales ? `${((net / u.sales) * 100).toFixed(1)}% of sales` : undefined },
        ],
      });
    }
  }
  if (withBistro) {
    const bistroPay = payrollFor.get("bistro") ?? 0;
    allocated += bistro + bistroOwnExp + bistroPay;
    // Same card machine as the shop, so the bank keeps the same fee.
    const bistroCard = (bistroRows2 ?? []).reduce((t: number, r: any) => t + num(r.card), 0);
    const bistroCardFee = cardFeeOn(bistroCard);
    const bNet = bistroSales - bistro - bistroOwnExp - bistroPay - bistroCardFee;
    units.push({
      key: "bistro",
      label: "Holy Bistro",
      kind: "bistro",
      sales: r2(bistroSales),
      gross: r2(bistroSales),
      costs: r2(bistro + bistroOwnExp + bistroPay + bistroCardFee),
      net: r2(bNet),
      facts: [
        { label: "Sales", value: fmtTHB(bistroSales), sub: `${loggedDays} of ${rangeDays} days logged by staff` },
        { label: "Cost of food & drinks", value: "not recorded", sub: "so gross profit = sales" },
        { label: "Expenses logged for the bistro", value: neg(bistroOwnExp) },
        { label: "Staff salaries", value: neg(bistroPay), sub: bistroStaff.length ? bistroStaff.join(", ") : "no team member set to Holy Bistro" },
        { label: "Rent & electricity", value: neg(bistro), sub: "Holy Bistro's own, from the Monthly report" },
        ...(bistroCardFee > 0
          ? [{ label: "Card machine fees", value: neg(bistroCardFee), sub: `${(CARD_FEE_RATE * 100).toFixed(1)}% of ${fmtTHB(bistroCard)} card sales` }]
          : []),
        { label: "Net profit", value: bNet < 0 ? neg(-bNet) : fmtTHB(bNet) },
      ],
    });
  }
  // Everything else: management salaries, expenses not tied to one shop.
  const sharedCosts = Math.max(0, dayToDay + overheads - allocated);
  if (sharedCosts > 0.5) {
    const sharedPay = [...people.values()].filter((p) => !kpi.branches.some((b) => b.name === p.branch)).reduce((t, p) => t + p.total, 0);
    units.push({
      key: "shared",
      label: "Shared costs",
      kind: "shared",
      sales: 0,
      gross: 0,
      costs: r2(sharedCosts),
      net: r2(-sharedCosts),
      facts: [
        ...(sharedPay > 0 ? [{ label: "Salaries not tied to one shop", value: neg(sharedPay) }] : []),
        { label: "Other shared costs", value: neg(Math.max(0, sharedCosts - sharedPay)), sub: "expenses logged for no one shop" },
      ],
    });
  }
  const byBusiness = {
    units,
    total: {
      sales: r2(units.reduce((t, u) => t + u.sales, 0)),
      gross: r2(units.reduce((t, u) => t + u.gross, 0)),
      costs: r2(units.reduce((t, u) => t + u.costs, 0)),
      net: r2(units.reduce((t, u) => t + u.net, 0)),
    },
  };

  // ------------------------------------------------------------- cash & bank
  const [{ data: accounts }, { data: txIn }, { data: fxRows }, { data: bagRows }] = await Promise.all([
    admin.from("bank_accounts").select("id, label, bank_name, role, active").eq("org_id", orgId).eq("active", true),
    admin
      .from("bank_transactions")
      .select("bank_account_id, direction, amount, category")
      .eq("org_id", orgId)
      .gte("txn_date", range.from)
      .lte("txn_date", range.to)
      .limit(5000),
    admin
      .from("currency_transactions")
      .select("branch_id, currency_code, foreign_amount, total_thb, fee_thb, created_at")
      .eq("org_id", orgId)
      .gte("created_at", `${range.from}T00:00:00+07:00`)
      .lte("created_at", `${range.to}T23:59:59+07:00`),
    admin
      .from("shop_sales_log")
      .select("branch_id, sale_date, cash_counted, cash_in_bag")
      .eq("org_id", orgId)
      .gte("sale_date", range.from)
      .lte("sale_date", range.to),
  ]);
  const bank = await Promise.all(
    ((accounts ?? []) as any[]).map(async (a) => {
      const { data: last } = await admin
        .from("bank_transactions")
        .select("balance_after, txn_date, txn_time")
        .eq("bank_account_id", a.id)
        .not("balance_after", "is", null)
        .order("txn_date", { ascending: false })
        // The statement's own row order first: SCB prints end-of-day interest
        // rows as 00:00 after that day's earlier transactions.
        .order("line_seq", { ascending: false, nullsFirst: false })
        .order("txn_time", { ascending: false })
        .limit(1)
        .maybeSingle();
      const tx = ((txIn ?? []) as any[]).filter((t) => t.bank_account_id === a.id);
      const sum = (dir: string) => r2(tx.filter((t) => t.direction === dir).reduce((s, t) => s + (Number(t.amount) || 0), 0));
      return {
        id: a.id as string,
        label: a.label as string,
        bank: a.bank_name as string,
        role: a.role as string,
        balance: last ? Number(last.balance_after) : null,
        asOf: (last?.txn_date as string | undefined) ?? null,
        moneyIn: sum("in"),
        moneyOut: sum("out"),
        otaIn: r2(tx.filter((t) => t.direction === "in" && t.category === "ota_payout").reduce((s, t) => s + (Number(t.amount) || 0), 0)),
      };
    })
  );

  const fx = new Map<string, { code: string; foreign: number; thb: number; fees: number; count: number }>();
  for (const r of (fxRows ?? []) as any[]) {
    if (branch !== "all" && !scopeIds.has(r.branch_id)) continue;
    const x = fx.get(r.currency_code) ?? { code: r.currency_code, foreign: 0, thb: 0, fees: 0, count: 0 };
    x.foreign += Number(r.foreign_amount) || 0;
    x.thb += Number(r.total_thb) || 0;
    x.fees += Number(r.fee_thb) || 0;
    x.count += 1;
    fx.set(r.currency_code, x);
  }
  const bags = ((bagRows ?? []) as any[]).filter((r) => branch === "all" || scopeIds.has(r.branch_id));
  const bagged = bags.filter((r) => r.cash_in_bag != null);
  const moneyBag = {
    days: bagged.length,
    inBag: r2(bagged.reduce((s, r) => s + (Number(r.cash_in_bag) || 0), 0)),
    coinsKept: r2(bagged.reduce((s, r) => s + Math.max(0, (Number(r.cash_counted) || 0) - (Number(r.cash_in_bag) || 0)), 0)),
    logs: bags.length,
  };

  // ----------------------------------------------------------- pending (PMS)
  const hostels = hostelsFor(branch);
  const recv = await Promise.all(hostels.map(async (h) => ({ h, r: await pmsReceivables(h.prop) })));
  const pending = recv.map(({ h, r }) =>
    r.ok
      ? {
          name: h.name,
          ok: true as const,
          ota: Object.entries(r.ota)
            .map(([key, o]) => ({ key, ...o }))
            .sort((a, b) => b.total - a.total),
          desk: r.desk,
        }
      : { name: h.name, ok: false as const, error: r.message }
  );
  const otaPending = pending.reduce((s, p) => s + (p.ok ? p.ota.reduce((t, o) => t + o.total, 0) : 0), 0);
  const otaOld = pending.reduce((s, p) => s + (p.ok ? p.ota.reduce((t, o) => t + o.old, 0) : 0), 0);
  const deskPending = pending.reduce((s, p) => s + (p.ok ? p.desk.total : 0), 0);

  // ---------------------------------------------------------------- per day
  // Salaries, rent, utilities and card fees spread evenly over the days, so the daily line is honest.
  const overheadPerDay = months.length ? (overheads + cardFees) / months.reduce((s, m) => s + m.days, 0) : 0;
  const days = kpi.days.map((d) => {
    const g = d.profit ?? d.revenue - d.cost;
    const exp = d.expenses;
    return { date: d.date, revenue: d.revenue, gross: g, expenses: exp + overheadPerDay, net: g - exp - overheadPerDay };
  });

  return {
    kpi,
    branches: scope,
    today: bangkokToday(),
    salesMix,
    byBusiness,
    profit: {
      revenue: kpi.revenue,
      gross,
      grossMargin: kpi.revenue ? gross / kpi.revenue : 0,
      cogs: kpi.cost,
      dayToDay,
      overheads,
      net,
      netMargin: kpi.revenue ? net / kpi.revenue : 0,
      hostel: kpi.hostel ?? null,
    },
    expenses: {
      total: dayToDay + overheads + cardFees,
      dayToDay,
      overheads,
      cardFees,
      overheadLines,
      categories: kpi.expenseCats.filter((c) => c.label !== "Salary advances"),
      advances: advancesInExpenses,
      items: kpi.expenseItems,
      missing,
      estimated,
    },
    days,
    cash: {
      bank,
      payments: kpi.payments,
      moneyBag,
      fx: [...fx.values()].sort((a, b) => b.thb - a.thb),
    },
    pending: { hostels: pending, otaPending: r2(otaPending), otaOld: r2(otaOld), deskPending: r2(deskPending) },
  };
}

export type FinanceData = Awaited<ReturnType<typeof loadFinance>>;
