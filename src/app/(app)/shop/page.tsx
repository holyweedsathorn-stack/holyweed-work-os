import { createClient } from "@/lib/supabase/server";
import { Topbar } from "@/components/Topbar";
import { LineChart } from "@/components/LineChart";
import { BarList } from "@/components/BarList";
import { DateRangePicker } from "@/components/DateRangePicker";
import { resolveRange } from "@/lib/range";
import { fmtTHB } from "@/lib/types";
import { LiveSalesStrip } from "@/components/LiveSalesStrip";
import { ShopKpiCards } from "@/components/ShopKpiCards";
import { loadShopKpi } from "@/lib/shop-kpi";
import { fmtDate as fmtDdMmYyyy } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function ShopPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; period?: string; from?: string; to?: string }>;
}) {
  const sp = await searchParams;
  const branch = sp.branch || "all";
  const range = resolveRange(sp.period, sp.from, sp.to);
  const supabase = await createClient();

  const [
    { kpi, branches, bySlugDate, dailyRevenue, dailyExpense, expenseRows, productRows, productPeriods, duplicateNote },
    { data: liveSnapshots },
  ] = await Promise.all([
    loadShopKpi(supabase, branch, range),
    // Most recent Silom snapshot per branch -- pared down to "one per
    // branch" below, since the DB just holds a short trail of them.
    supabase.from("pos_live_snapshots").select("*").order("captured_at", { ascending: false }).limit(20),
  ]);

  const latestSnapshotByBranch = new Map<string, any>();
  for (const snap of (liveSnapshots ?? []) as any[]) {
    if (!latestSnapshotByBranch.has(snap.branch_id)) latestSnapshotByBranch.set(snap.branch_id, snap);
  }

  // --------------------------------------------------------------- charts
  const dates = [...bySlugDate.keys()].sort();
  const fmtDate = (iso: string) => fmtDdMmYyyy(iso);

  const branchSeries = (slug: "sathorn" | "sukhumvit", label: string) => ({
    key: slug,
    label,
    color: `var(--${slug})`,
    data: dates.map((d) => ({ x: fmtDate(d), y: bySlugDate.get(d)?.[slug] || 0 })),
  });

  const salesSeries =
    branch === "sukhumvit"
      ? [branchSeries("sukhumvit", "Sukhumvit 22")]
      : branch === "sathorn"
        ? [branchSeries("sathorn", "Sathorn")]
        : [branchSeries("sathorn", "Sathorn"), branchSeries("sukhumvit", "Sukhumvit 22")];

  // Real revenue vs real spend, day by day — no seeded figures.
  const revVsExp = [
    {
      key: "rev",
      label: "Revenue",
      color: "var(--accent)",
      data: dates.map((d) => ({ x: fmtDate(d), y: dailyRevenue.get(d) || 0 })),
    },
    {
      key: "exp",
      label: "Expenses",
      color: "var(--warning)",
      data: dates.map((d) => ({ x: fmtDate(d), y: dailyExpense.get(d) || 0 })),
    },
  ];

  const branchLabel =
    branch === "all" ? "All branches" : (branches ?? []).find((b) => b.slug === branch)?.name;
  const tickEvery = Math.max(1, Math.ceil(dates.length / 12));
  const noData = dates.length === 0;

  return (
    <>
      <Topbar
        title="Shop dashboard"
        sub={`${branchLabel} · ${range.from} → ${range.to}`}
        branch={branch}
      />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        <LiveSalesStrip
          branches={(branches ?? []).filter((b) => branch === "all" || b.slug === branch)}
          latestByBranch={latestSnapshotByBranch}
        />

        <DateRangePicker preset={range.preset} from={range.from} to={range.to} />

        {noData && (
          <div className="card mb-4">
            <p className="text-[13px] text-inkMuted">
              No sales recorded in this period. Pick another range, or import the Silom report for
              these dates from <b>Import sales</b>.
            </p>
          </div>
        )}

        <ShopKpiCards d={kpi} />

        <div className="grid gap-3.5 mt-3.5 items-start grid-cols-1 lg:grid-cols-[2fr_1fr]">
          <div className="card">
            <div className="flex items-baseline justify-between mb-3.5 flex-wrap gap-2">
              <h3 className="font-display text-[15px] font-semibold">Sales by day</h3>
              <div className="flex gap-4 text-[12px] text-inkSecondary font-medium">
                {salesSeries.map((s) => (
                  <span key={s.key} className="flex items-center gap-1.5">
                    <span className="w-3.5 h-0.5 rounded" style={{ background: s.color }} /> {s.label}
                  </span>
                ))}
              </div>
            </div>
            {noData ? (
              <p className="text-[13px] text-inkMuted">Nothing to plot for these dates.</p>
            ) : (
              <LineChart series={salesSeries} area height={230} xTickEvery={tickEvery} yFormat="thbk" />
            )}
          </div>

          <div className="card">
            <h3 className="font-display text-[15px] font-semibold mb-3.5">Expense breakdown</h3>
            {expenseRows.length === 0 ? (
              <p className="text-[13px] text-inkMuted">No expenses recorded for these dates.</p>
            ) : (
              <BarList rows={expenseRows} fmt={fmtTHB} />
            )}
          </div>
        </div>

        <div className="grid gap-3.5 mt-3.5 items-start grid-cols-1 lg:grid-cols-[2fr_1fr]">
          <div className="card">
            <div className="flex items-baseline justify-between mb-3.5 flex-wrap gap-2">
              <h3 className="font-display text-[15px] font-semibold">Revenue vs. expenses</h3>
              <div className="flex gap-4 text-[12px] text-inkSecondary font-medium">
                <span className="flex items-center gap-1.5">
                  <span className="w-3.5 h-0.5 rounded" style={{ background: "var(--accent)" }} />{" "}
                  Revenue
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3.5 h-0.5 rounded" style={{ background: "var(--warning)" }} />{" "}
                  Expenses
                </span>
              </div>
            </div>
            {noData ? (
              <p className="text-[13px] text-inkMuted">Nothing to plot for these dates.</p>
            ) : (
              <LineChart series={revVsExp} height={210} xTickEvery={tickEvery} yFormat="thbk" />
            )}
          </div>

          <div className="card">
            <h3 className="font-display text-[15px] font-semibold mb-1">Top products</h3>
            {productPeriods.length > 0 && (
              <p className="text-[11.5px] text-inkMuted mb-3">
                Money actually taken, after discounts. Covers the imported period
                {productPeriods.length > 1 ? "s" : ""} {productPeriods.join(", ")} — not the exact
                dates above. {duplicateNote}
              </p>
            )}
            {productRows.length === 0 ? (
              <p className="text-[13px] text-inkMuted">
                No product data covering these dates. Import a Sales by Product report.
              </p>
            ) : (
              <BarList rows={productRows} fmt={fmtTHB} />
            )}
          </div>
        </div>
      </div>
    </>
  );
}
