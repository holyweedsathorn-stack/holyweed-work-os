import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireManager } from "@/lib/guard";
import { Topbar } from "@/components/Topbar";
import { addDays, bangkokToday, fmtTHB } from "@/lib/types";
import { fmtDate } from "@/lib/dates";
import { SHOP_SALES_TOLERANCE } from "@/lib/shop-sales";
import { loadCashCheck } from "@/lib/cash-check";

export const dynamic = "force-dynamic";

const RANGES = [30, 60, 90] as const;
const signed = (v: number) => (Math.abs(v) < 0.5 ? "฿0" : `${v < 0 ? "−" : "+"}${fmtTHB(Math.abs(v))}`);
const tone = (v: number) => (v < -SHOP_SALES_TOLERANCE ? "var(--critical)" : v > SHOP_SALES_TOLERANCE ? "var(--warning)" : "var(--good)");
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** Cash short/over at closing, per day and per person on shift. */
export default async function CashCheckPage({ searchParams }: { searchParams: Promise<{ branch?: string; days?: string }> }) {
  const sp = await searchParams;
  const branch = sp.branch || "all";
  const range = RANGES.includes(Number(sp.days) as (typeof RANGES)[number]) ? Number(sp.days) : 30;
  const guard = await requireManager("cashCheck.view");
  if (!guard.ok) {
    return (
      <>
        <Topbar title="Cash short/over" sub="" branch={branch} />
        <p className="p-7 text-[13px] text-inkMuted">{guard.error}</p>
      </>
    );
  }

  const admin = createAdminClient();
  const today = bangkokToday();
  const from = addDays(today, -range);
  const { data: branchRows } = await admin.from("branches").select("id, name, slug").eq("org_id", guard.orgId).order("name");
  const all = (branchRows ?? []) as { id: string; name: string; slug: string }[];
  const shops = all.filter((b) => branch === "all" || b.slug === branch);
  const shopName = new Map(all.map((b) => [b.id, b.name]));
  const { days, people, totals } = await loadCashCheck(admin, guard.orgId, shops.map((b) => b.id), from, today);

  const qs = (d: number) => `?${new URLSearchParams({ ...(branch !== "all" ? { branch } : {}), days: String(d) })}`;
  const flagged = people.filter((p) => p.flagged);

  return (
    <>
      <Topbar title="Cash short/over" sub="Drawer count at closing vs. Silom's cash, by day and by person" branch={branch} />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        <div className="flex gap-2 mb-3.5">
          {RANGES.map((d) => (
            <Link
              key={d}
              href={qs(d)}
              className="chip"
              style={d === range ? { background: "var(--accent)", color: "white" } : { background: "var(--surface-2)", color: "var(--ink-muted)" }}
            >
              Last {d} days
            </Link>
          ))}
        </div>

        <div className="grid gap-3.5 grid-cols-2 lg:grid-cols-4">
          <Kpi label="Days counted" value={String(totals.days)} sub={`${fmtDate(from)} – ${fmtDate(today)}`} />
          <Kpi label="Short days" value={`${totals.shortDays}`} sub={totals.days ? `${pct(totals.shortRate)} of days` : "—"} color={totals.shortDays ? "var(--critical)" : undefined} />
          <Kpi label="Total short" value={signed(totals.short)} sub={`${totals.overDays} over day${totals.overDays === 1 ? "" : "s"}: ${signed(totals.over)}`} color={totals.short ? "var(--critical)" : undefined} />
          <Kpi label="Net" value={signed(totals.net)} sub="short and over together" color={tone(totals.net)} />
        </div>

        {flagged.length > 0 && (
          <div className="card mt-3.5" style={{ borderColor: "var(--critical)", background: "var(--critical-soft)" }}>
            <p className="text-[13px] m-0">
              <b>Worth a look:</b> {flagged.map((p) => p.name).join(", ")} {flagged.length > 1 ? "were" : "was"} on shift for a short drawer much more often than
              the shops overall ({pct(totals.shortRate)} of days). Check those days&apos; photos and notes, and who else was there, before talking to anyone.
            </p>
          </div>
        )}

        <div className="card mt-3.5">
          <h3 className="font-display text-[15px] font-semibold mb-1">By person</h3>
          <p className="text-[12px] text-inkMuted mb-3">
            Every person clocked in at that shop that day shares the day&apos;s result, plus whoever counted the drawer. Differences under {fmtTHB(SHOP_SALES_TOLERANCE)} are
            coins and rounding and don&apos;t count as short or over.
            <br />
            One short day says little; look for someone who keeps turning up on short days.
          </p>
          {people.length === 0 ? (
            <p className="text-[13px] text-inkMuted m-0">No closing counts in this period.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[12.8px]">
                <thead>
                  <tr className="text-[11.5px] text-inkMuted">
                    <th className="pb-1.5 pr-2 font-semibold text-left">Person</th>
                    <th className="pb-1.5 pr-2 font-semibold text-right">Days on shift</th>
                    <th className="pb-1.5 pr-2 font-semibold text-right">Short days</th>
                    <th className="pb-1.5 pr-2 font-semibold text-right">Short rate</th>
                    <th className="pb-1.5 pr-2 font-semibold text-right">Short total</th>
                    <th className="pb-1.5 pr-2 font-semibold text-right">Over days</th>
                    <th className="pb-1.5 pr-2 font-semibold text-right">Net</th>
                    <th className="pb-1.5 font-semibold text-right">Counted drawer</th>
                  </tr>
                </thead>
                <tbody>
                  {people.map((p) => (
                    <tr key={p.id} style={{ borderTop: "1px solid var(--line)", background: p.flagged ? "var(--critical-soft)" : undefined }}>
                      <td className="py-1.5 pr-2 font-semibold">{p.name}</td>
                      <td className="py-1.5 pr-2 text-right num">{p.days}</td>
                      <td className="py-1.5 pr-2 text-right num" style={{ color: p.shortDays ? "var(--critical)" : undefined }}>
                        {p.shortDays}
                      </td>
                      <td className="py-1.5 pr-2 text-right num">{pct(p.shortRate)}</td>
                      <td className="py-1.5 pr-2 text-right num" style={{ color: p.shortTotal ? "var(--critical)" : undefined }}>
                        {p.shortTotal ? signed(p.shortTotal) : "—"}
                      </td>
                      <td className="py-1.5 pr-2 text-right num">{p.overDays || "—"}</td>
                      <td className="py-1.5 pr-2 text-right num font-semibold" style={{ color: tone(p.net) }}>
                        {signed(p.net)}
                      </td>
                      <td className="py-1.5 text-right num">
                        {p.closedDays ? `${p.closedDays}×${p.closedShortDays ? ` (${p.closedShortDays} short)` : ""}` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card mt-3.5">
          <h3 className="font-display text-[15px] font-semibold mb-1">By day</h3>
          <p className="text-[12px] text-inkMuted mb-3">
            Expected is Silom&apos;s cash for the day (the imported figure when there is one). Photos of each count are on Import sales → staff figures.
          </p>
          {days.length === 0 ? (
            <p className="text-[13px] text-inkMuted m-0">No closing counts in this period.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[12.8px]">
                <thead>
                  <tr className="text-[11.5px] text-inkMuted">
                    <th className="pb-1.5 pr-2 font-semibold text-left">Day</th>
                    <th className="pb-1.5 pr-2 font-semibold text-left">Shop</th>
                    <th className="pb-1.5 pr-2 font-semibold text-right">Expected</th>
                    <th className="pb-1.5 pr-2 font-semibold text-right">Counted</th>
                    <th className="pb-1.5 pr-2 font-semibold text-right">Difference</th>
                    <th className="pb-1.5 font-semibold text-left pl-3">On shift</th>
                  </tr>
                </thead>
                <tbody>
                  {days.map((d) => {
                    const bad = Math.abs(d.diff) > SHOP_SALES_TOLERANCE;
                    return (
                      <tr key={`${d.branchId}${d.date}`} style={{ borderTop: "1px solid var(--line)", background: d.diff < -SHOP_SALES_TOLERANCE ? "var(--critical-soft)" : undefined }}>
                        <td className="py-1.5 pr-2 whitespace-nowrap">{fmtDate(d.date)}</td>
                        <td className="py-1.5 pr-2 whitespace-nowrap">{shopName.get(d.branchId)}</td>
                        <td className="py-1.5 pr-2 text-right num">{fmtTHB(d.expected)}</td>
                        <td className="py-1.5 pr-2 text-right num">{fmtTHB(d.counted)}</td>
                        <td className="py-1.5 pr-2 text-right num font-semibold" style={{ color: bad ? tone(d.diff) : "var(--ink-muted)" }}>
                          {bad ? signed(d.diff) : "OK"}
                        </td>
                        <td className="py-1.5 pl-3 text-[12px]">
                          {d.staff.map((s) => s.name).join(", ") || "—"}
                          <span className="text-inkMuted"> · counted by {d.closedBy}</span>
                          {d.notes && <div className="text-inkMuted">“{d.notes}”</div>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function Kpi({ label, value, sub, color }: { label: string; value: string; sub: string; color?: string }) {
  return (
    <div className="card">
      <div className="text-[12px] text-inkMuted">{label}</div>
      <div className="num text-[22px] font-semibold mt-1" style={{ color }}>
        {value}
      </div>
      <div className="text-[12px] text-inkMuted">{sub}</div>
    </div>
  );
}
