import { createAdminClient } from "@/lib/supabase/admin";
import { requireManager } from "@/lib/guard";
import { Topbar } from "@/components/Topbar";
import { StockSetup } from "@/components/StockSetup";
import { StockMovements, DeleteCountButton, type MovementRow } from "@/components/StockMovements";
import { addDays, bangkokToday, fmtTHB } from "@/lib/types";
import { fmtDate } from "@/lib/dates";
import { MOVEMENT_LABEL, STOCK_COUNT_EVERY_DAYS, STOCK_TOLERANCE_G, STOCK_TOLERANCE_PCT, loadCountResults, type CountResult, type MovementKind } from "@/lib/stock";

export const dynamic = "force-dynamic";

const g = (n: number | null) => (n === null ? "—" : `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}g`);
const signedG = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}g`;

/**
 * Weekly flower count and shrinkage: what should have been on the shelf
 * (last count + in − out − sold in Silom) against what staff weighed.
 */
export default async function StockPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const sp = await searchParams;
  const branch = sp.branch || "all";
  const guard = await requireManager("stock.view");
  if (!guard.ok) {
    return (
      <>
        <Topbar title="Stock & shrinkage" sub="" branch={branch} />
        <p className="p-7 text-[13px] text-inkMuted">{guard.error}</p>
      </>
    );
  }

  const admin = createAdminClient();
  const today = bangkokToday();
  const { data: branchRows } = await admin.from("branches").select("id, name, slug").eq("org_id", guard.orgId).order("name");
  const allBranches = (branchRows ?? []) as { id: string; name: string; slug: string }[];
  const shops = allBranches.filter((b) => branch === "all" || b.slug === branch);
  const shopName = new Map(allBranches.map((b) => [b.id, b.name]));

  const [{ results, items }, { data: products }, { data: links, error: setupError }, { data: moveRows }] = await Promise.all([
    loadCountResults(admin, guard.orgId, shops.map((b) => b.id), 6),
    admin.from("products").select("id, name, category").eq("org_id", guard.orgId).order("name").limit(2000),
    admin.from("stock_item_products").select("stock_item_id, product_id, grams_per_unit, stock_items!inner(org_id)").eq("stock_items.org_id", guard.orgId),
    admin
      .from("stock_movements")
      .select("id, branch_id, kind, grams, moved_on, note, recorded_by_name, stock_items(name)")
      .eq("org_id", guard.orgId)
      .in("branch_id", shops.map((b) => b.id))
      .gte("moved_on", addDays(today, -30))
      .order("moved_on", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(200),
  ]);

  if (setupError?.message?.includes("does not exist")) {
    return (
      <>
        <Topbar title="Stock & shrinkage" sub="Weekly flower count" branch={branch} />
        <div className="card m-7">
          <p className="text-[13px] m-0">Run migration <b>0064_stock_counts.sql</b> in Supabase to turn this on.</p>
        </div>
      </>
    );
  }

  const movements: MovementRow[] = (moveRows ?? []).map((m: any) => ({
    id: m.id,
    on: m.moved_on,
    shop: shopName.get(m.branch_id) ?? "—",
    item: m.stock_items?.name ?? "—",
    kind: MOVEMENT_LABEL[m.kind as MovementKind] ?? m.kind,
    grams: Number(m.grams),
    note: m.note,
    by: m.recorded_by_name,
  }));

  const latestBy = new Map<string, CountResult>();
  for (const r of results) if (!latestBy.has(r.branchId)) latestBy.set(r.branchId, r);

  return (
    <>
      <Topbar title="Stock & shrinkage" sub="Weekly flower count vs. what should be on the shelf" branch={branch} />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        {/* One summary per shop */}
        <div className="grid gap-3.5 grid-cols-1 sm:grid-cols-2">
          {shops.map((b) => {
            const last = latestBy.get(b.id);
            const due = !last || last.countedOn <= addDays(today, -STOCK_COUNT_EVERY_DAYS);
            return (
              <div key={b.id} className="card">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-semibold text-[14px]">{b.name}</span>
                  <span className="text-[12px] font-semibold" style={{ color: due ? "var(--warning)" : "var(--good)" }}>
                    {due ? "Count due" : "Counted this week"}
                  </span>
                </div>
                {!last ? (
                  <p className="text-[12.5px] text-inkMuted mt-1.5 mb-0">No count yet. Staff count from the Stock tab on their phone.</p>
                ) : !last.from ? (
                  <p className="text-[12.5px] text-inkMuted mt-1.5 mb-0">First count on {fmtDate(last.countedOn)}: that&apos;s the starting point. Shrinkage shows from the next count.</p>
                ) : !last.salesComplete ? (
                  <p className="text-[12.5px] mt-1.5 mb-0" style={{ color: "var(--warning)" }}>
                    Last count {fmtDate(last.countedOn)}: import Silom sales by product for {fmtDate(last.from)} – {fmtDate(last.countedOn)} to see the result.
                  </p>
                ) : (
                  <>
                    <div className="num text-[24px] font-semibold mt-1.5" style={{ color: last.flaggedCount ? "var(--critical)" : "var(--good)" }}>
                      {last.flaggedCount ? `−${g(last.missingGrams)}` : "Nothing missing"}
                    </div>
                    <div className="text-[12.5px] text-inkMuted">
                      {last.flaggedCount ? `${last.flaggedCount} strain${last.flaggedCount > 1 ? "s" : ""} short${last.missingValue ? ` · about ${fmtTHB(last.missingValue)}` : ""} · ` : ""}
                      count of {fmtDate(last.countedOn)} by {last.countedBy}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>

        <div className="card mt-3.5">
          <h3 className="font-display text-[15px] font-semibold mb-1">Counts</h3>
          <p className="text-[12px] text-inkMuted mb-3">
            Expected = last count + in − out − sold in Silom. Differences under {STOCK_TOLERANCE_G}g or {STOCK_TOLERANCE_PCT}% are scale error and not flagged.
            <br />
            Staff never see the expected numbers.
          </p>
          {results.length === 0 ? (
            <p className="text-[13px] text-inkMuted m-0">No counts yet.</p>
          ) : (
            results.map((r) => {
              const isLatest = latestBy.get(r.branchId)?.countId === r.countId;
              return (
                <details key={r.countId} open={isLatest} className="py-2.5" style={{ borderTop: "1px solid var(--line)" }}>
                  <summary className="cursor-pointer text-[13.5px] font-semibold">
                    {shopName.get(r.branchId)} · {fmtDate(r.countedOn)} ·{" "}
                    <span style={{ color: !r.from || !r.salesComplete ? "var(--ink-muted)" : r.flaggedCount ? "var(--critical)" : "var(--good)" }}>
                      {!r.from ? "starting count" : !r.salesComplete ? "waiting for Silom sales" : r.flaggedCount ? `−${g(r.missingGrams)}${r.missingValue ? ` (${fmtTHB(r.missingValue)})` : ""}` : "OK"}
                    </span>
                  </summary>
                  <div className="text-[12px] text-inkMuted mt-1">
                    Counted by {r.countedBy}
                    {r.from ? ` · covers ${fmtDate(r.from)} – ${fmtDate(r.countedOn)}` : ""}
                    {r.note ? ` · “${r.note}”` : ""}
                  </div>
                  {r.from && !r.salesComplete && (
                    <p className="text-[12.5px] mt-1.5 mb-0" style={{ color: "var(--warning)" }}>
                      Import Silom&apos;s Sales by product for {fmtDate(r.from)} – {fmtDate(r.countedOn)} (Import sales) to work out what was sold.
                    </p>
                  )}
                  <div className="overflow-x-auto mt-2">
                    <table className="w-full text-[12.8px]">
                      <thead>
                        <tr className="text-[11.5px] text-inkMuted">
                          <th className="pb-1.5 pr-2 font-semibold text-left">Strain</th>
                          <th className="pb-1.5 pr-2 font-semibold text-right">Last count</th>
                          <th className="pb-1.5 pr-2 font-semibold text-right">In</th>
                          <th className="pb-1.5 pr-2 font-semibold text-right">Out</th>
                          <th className="pb-1.5 pr-2 font-semibold text-right">Sold</th>
                          <th className="pb-1.5 pr-2 font-semibold text-right">Expected</th>
                          <th className="pb-1.5 pr-2 font-semibold text-right">Counted</th>
                          <th className="pb-1.5 pr-2 font-semibold text-right">Difference</th>
                          <th className="pb-1.5 font-semibold text-right">Value</th>
                        </tr>
                      </thead>
                      <tbody>
                        {r.lines.map((l) => (
                          <tr key={l.itemId} style={{ borderTop: "1px solid var(--line)", background: l.flagged ? "var(--critical-soft)" : undefined }}>
                            <td className="py-1.5 pr-2">{l.name}</td>
                            <td className="py-1.5 pr-2 text-right num">{g(l.start)}</td>
                            <td className="py-1.5 pr-2 text-right num">{l.inGrams ? g(l.inGrams) : "—"}</td>
                            <td className="py-1.5 pr-2 text-right num">{l.outGrams ? g(l.outGrams) : "—"}</td>
                            <td className="py-1.5 pr-2 text-right num">{g(l.sold)}</td>
                            <td className="py-1.5 pr-2 text-right num">{g(l.expected)}</td>
                            <td className="py-1.5 pr-2 text-right num font-semibold">{g(l.counted)}</td>
                            <td
                              className="py-1.5 pr-2 text-right num font-semibold"
                              style={{ color: l.diff === null ? undefined : l.flagged ? "var(--critical)" : "var(--ink-muted)" }}
                            >
                              {l.diff === null ? "—" : signedG(l.diff)}
                            </td>
                            <td className="py-1.5 text-right num">{l.value === null ? "—" : `${l.value < 0 ? "−" : ""}${fmtTHB(Math.abs(l.value))}`}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="text-right mt-1.5">
                    <DeleteCountButton id={r.countId} />
                  </div>
                </details>
              );
            })
          )}
        </div>

        <div className="card mt-3.5">
          <h3 className="font-display text-[15px] font-semibold mb-1">Flower in and out</h3>
          <p className="text-[12px] text-inkMuted mb-3">Deliveries, moves between shops and waste. Staff log these from their Stock tab; you can add or fix them here.</p>
          <StockMovements
            rows={movements}
            branches={shops.map((b) => ({ id: b.id, name: b.name }))}
            items={items.filter((i) => i.active).map((i) => ({ id: i.id, name: i.name }))}
            today={today}
          />
        </div>

        <details className="card mt-3.5" open={items.length === 0}>
          <summary className="cursor-pointer font-display text-[15px] font-semibold">Strains to count ({items.filter((i) => i.active).length})</summary>
          <p className="text-[12px] text-inkMuted mt-1 mb-3">
            Add each flower strain, then link the Silom products that sell it, so the app knows how many grams were sold.
          </p>
          <StockSetup
            items={items}
            products={(products ?? []) as { id: string; name: string; category: string | null }[]}
            links={(links ?? []) as unknown as { stock_item_id: string; product_id: string; grams_per_unit: number }[]}
          />
        </details>
      </div>
    </>
  );
}
