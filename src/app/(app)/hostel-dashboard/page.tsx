import { createAdminClient } from "@/lib/supabase/admin";
import { requireManager } from "@/lib/guard";
import { Topbar } from "@/components/Topbar";
import { DateRangePicker } from "@/components/DateRangePicker";
import { LineChart } from "@/components/LineChart";
import { BarList } from "@/components/BarList";
import { resolveRange } from "@/lib/range";
import { fmtTHB } from "@/lib/types";
import { fmtDate } from "@/lib/dates";
import { DORM_BEDS, PRIVATE_ROOMS, UNITS, hostelViewFromPms, loadHostelDashboard } from "@/lib/hostel-dashboard";
import { addDays } from "@/lib/types";
import { hostelsFor, loadHostelRevenue, mergeHostelRevenue, type HostelRevenueResult } from "@/lib/hostel-revenue";

export const dynamic = "force-dynamic";

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** Occupancy, booking sources and desk takings for the hostel. */
export default async function HostelDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; period?: string; from?: string; to?: string }>;
}) {
  const sp = await searchParams;
  const branch = sp.branch || "all";
  const range = resolveRange(sp.period ?? "30d", sp.from, sp.to);
  const guard = await requireManager("hostel.dashboard");
  if (!guard.ok) {
    return (
      <>
        <Topbar title="Hostel dashboard" sub="" branch={branch} />
        <p className="p-7 text-[13px] text-inkMuted">{guard.error}</p>
      </>
    );
  }

  const span = Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86400000) + 1;
  const hostels = hostelsFor(branch);
  const loadAll = async (from: string, to: string): Promise<HostelRevenueResult> => {
    const rs = await Promise.all(hostels.map((h) => loadHostelRevenue(from, to, h.prop)));
    const bad = rs.find((r) => !r.ok);
    if (bad && !bad.ok) return bad;
    const merged = mergeHostelRevenue(rs.flatMap((r) => (r.ok ? [r.data] : [])));
    return merged ? { ok: true, data: merged } : { ok: false, error: "No hostel at this shop." };
  };
  const admin = createAdminClient();
  const { data: shopRows } =
    branch === "all" ? { data: null } : await admin.from("branches").select("id").eq("org_id", guard.orgId).eq("slug", branch);
  const shopIds = shopRows ? shopRows.map((b) => b.id as string) : null;
  const [log, pms, pmsPrev] = await Promise.all([
    loadHostelDashboard(admin, guard.orgId, range.from, range.to, shopIds),
    loadAll(range.from, range.to),
    loadAll(addDays(range.from, -span), addDays(range.from, -1)),
  ]);
  const rev = pms.ok ? pms.data : null;
  // Occupancy, check-ins and sources come from the PMS bookings when it's reachable;
  // the Hostel Log is the fallback and still supplies the money taken at the desk.
  const fromPms = rev ? hostelViewFromPms(rev, pmsPrev.ok ? pmsPrev.data : null) : null;
  const d = { ...log, ...(fromPms ?? {}) };
  const t = rev?.totals;
  const chanRows = rev ? Object.entries(rev.channels).sort((a, b) => b[1].rev - a[1].rev) : [];
  const occ = d.occupancy;
  const diff = occ.total - d.prevOccupancy;
  const tickEvery = Math.max(1, Math.ceil(occ.byDay.length / 12));
  const totalStays = d.sources.reduce((s, x) => s + x.stays, 0);
  const otaStays = d.sources.filter((s) => s.key !== "direct" && s.key !== "other").reduce((s, x) => s + x.stays, 0);

  return (
    <>
      <Topbar
        title="Hostel dashboard"
        sub={
          rev
            ? `${hostels.map((h) => h.name).join(" + ")} · ${rev.units} beds to sell: ${rev.units - (rev.units_by_type.dorm ?? 0)} private rooms + ${rev.units_by_type.dorm ?? 0} dorm beds`
            : `${UNITS} beds to sell: ${PRIVATE_ROOMS} private rooms + ${DORM_BEDS} dorm beds`
        }
        branch={branch}
      />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        <div className="mb-3.5">
          <DateRangePicker preset={range.preset} from={range.from} to={range.to} />
        </div>

        <div className="grid gap-3.5 grid-cols-2 lg:grid-cols-4">
          <Kpi
            label="Occupancy"
            value={occ.nights ? pct(occ.total) : t && t.avail ? pct(t.sold / t.avail) : "—"}
            sub={
              occ.nights && (!fromPms || pmsPrev.ok)
                ? `${diff >= 0 ? "▲" : "▼"} ${Math.abs(Math.round(diff * 100))} pts vs. previous ${occ.nights} days`
                : t && t.avail
                  ? `${t.sold} of ${t.avail} bed-nights`
                  : "No nights yet in this range"
            }
            color={diff >= 0 ? "var(--good)" : "var(--critical)"}
          />
          <Kpi label="Private rooms / dorm" value={`${pct(occ.privatePct)} / ${pct(occ.dormPct)}`} sub={`${occ.unitNights} bed-nights sold`} />
          <Kpi label="Check-ins" value={String(d.arrivals)} sub={d.avgStay != null ? `average stay ${d.avgStay.toFixed(1)} nights` : "—"} />
          <Kpi label="In house now" value={String(d.inHouse.total)} sub={`${d.inHouse.private} private · ${d.inHouse.dorm} dorm`} />
        </div>

        <div className="card mt-3.5">
          <h3 className="font-display text-[15px] font-semibold mb-1">Room revenue (from the PMS)</h3>
          {!rev || !t ? (
            <p className="text-[12.5px] m-0" style={{ color: "var(--warning)" }}>
              {pms.ok ? "" : pms.error} The PMS needs its revenue update (api/workos/revenue) deployed before money shows here.
            </p>
          ) : (
            <>
              <p className="text-[12px] text-inkMuted mb-3">
                Earned by night stayed, same as the PMS Reports tab. OTA commission is the real fee where the PMS has it (payout, fee or OTA
                invoice), otherwise the commission % in PMS Setup. The room money itself is rung through the shop&apos;s Silom (Sathorn or Sukhumvit 22), so it&apos;s already in shop sales;
                only the OTA commission is taken off that shop&apos;s gross profit.
              </p>
              <div className="grid gap-2.5 grid-cols-2 lg:grid-cols-5">
                <Mini label="Room revenue + extras" value={fmtTHB(t.roomRev + t.extras - t.discounts)} />
                <Mini label="OTA commission & fees" value={`−${fmtTHB(t.comm)}`} />
                <Mini label="Net after commission" value={fmtTHB(t.net)} />
                <Mini label="Average rate per bed-night" value={t.sold ? fmtTHB(t.roomRev / t.sold) : "—"} />
                <Mini label="Revenue per available bed" value={t.avail ? fmtTHB(t.roomRev / t.avail) : "—"} />
              </div>
              {chanRows.length > 0 && (
                <div className="overflow-x-auto mt-3">
                  <table className="w-full text-[12.8px]">
                    <thead>
                      <tr className="text-[11.5px] text-inkMuted">
                        <th className="pb-1.5 pr-2 font-semibold text-left">Channel</th>
                        <th className="pb-1.5 pr-2 font-semibold text-right">Nights</th>
                        <th className="pb-1.5 pr-2 font-semibold text-right">Room revenue</th>
                        <th className="pb-1.5 pr-2 font-semibold text-right">Commission</th>
                        <th className="pb-1.5 pr-2 font-semibold text-right">Rate</th>
                        <th className="pb-1.5 font-semibold text-right">Net</th>
                      </tr>
                    </thead>
                    <tbody>
                      {chanRows.map(([k, c]) => (
                        <tr key={k} style={{ borderTop: "1px solid var(--line)" }}>
                          <td className="py-1.5 pr-2">
                            {c.label}
                            {c.actual && <span className="text-inkMuted"> · invoice</span>}
                          </td>
                          <td className="py-1.5 pr-2 text-right num">{c.nights}</td>
                          <td className="py-1.5 pr-2 text-right num">{fmtTHB(c.rev)}</td>
                          <td className="py-1.5 pr-2 text-right num">{c.comm ? `−${fmtTHB(c.comm)}` : "—"}</td>
                          <td className="py-1.5 pr-2 text-right num">{c.rev ? `${Math.round((c.comm / c.rev) * 1000) / 10}%` : "—"}</td>
                          <td className="py-1.5 text-right num font-semibold">{fmtTHB(c.rev - c.comm)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>

        <div className="card mt-3.5">
          <h3 className="font-display text-[15px] font-semibold mb-3.5">Occupancy by night</h3>
          {occ.byDay.length < 2 ? (
            <p className="text-[13px] text-inkMuted m-0">Pick a longer range to see the trend.</p>
          ) : (
            <LineChart
              series={[{ key: "occ", label: "Occupancy %", color: "var(--accent)", data: occ.byDay.map((x) => ({ x: fmtDate(x.date).slice(0, 5), y: Math.round(x.pct * 100) })) }]}
              area
              height={220}
              xTickEvery={tickEvery}
              yFormat="number"
            />
          )}
        </div>

        <div className="grid gap-3.5 grid-cols-1 lg:grid-cols-3 mt-3.5">
          <div className="card">
            <h3 className="font-display text-[15px] font-semibold mb-1">Where guests book</h3>
            <p className="text-[12px] text-inkMuted mb-3">{fromPms ? "Bed-nights stayed in this range, by booking channel." : "Nights from guests who checked in in this range."}</p>
            {d.sources.length === 0 ? (
              <p className="text-[13px] text-inkMuted m-0">No check-ins in this range.</p>
            ) : (
              <BarList rows={d.sources.map((s) => ({ label: `${s.label} · ${s.stays} stay${s.stays > 1 ? "s" : ""}`, value: s.nights }))} fmt={(v) => `${v} nights`} />
            )}
          </div>

          <div className="card">
            <h3 className="font-display text-[15px] font-semibold mb-1">Busiest nights</h3>
            <p className="text-[12px] text-inkMuted mb-3">Average occupancy by night of the week.</p>
            <BarList rows={d.weekdays.map((w) => ({ label: w.label, value: Math.round(w.pct * 100) }))} fmt={(v) => `${v}%`} />
          </div>

          <div className="card">
            <h3 className="font-display text-[15px] font-semibold mb-1">Taken at the desk</h3>
            <p className="text-[12px] text-inkMuted mb-3">Cash and bank transfers recorded at check-in and for extensions. Booking-site stays are paid by the site.</p>
            <div className="grid grid-cols-2 gap-2.5">
              <Mini label="Cash" value={fmtTHB(d.money.cash)} />
              <Mini label="Bank transfer" value={fmtTHB(d.money.transfer)} />
              <Mini label="Paid via booking sites" value={`${d.money.ota} stay${d.money.ota === 1 ? "" : "s"}`} />
              <Mini label="Booking sites' share" value={totalStays ? pct(otaStays / totalStays) : "—"} />
            </div>
          </div>
        </div>

        <p className="text-[11.5px] text-inkMuted mt-3.5">
          {fromPms
            ? "Occupancy, check-ins, sources and in house come from the PMS bookings (the booked dates). \"Taken at the desk\" comes from the Hostel Log."
            : "Worked out from the Hostel Log, because the PMS couldn't be reached. A guest never checked out still counts as in house, so check out everyone who has left to keep these numbers right."}
        </p>
      </div>
    </>
  );
}

function Kpi({ label, value, sub, color }: { label: string; value: string; sub: string; color?: string }) {
  return (
    <div className="card">
      <div className="text-[12px] text-inkMuted">{label}</div>
      <div className="num text-[22px] font-semibold mt-1">{value}</div>
      <div className="text-[12px]" style={{ color: color ?? "var(--ink-muted)" }}>
        {sub}
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[10px] p-2.5" style={{ background: "var(--surface-2)" }}>
      <div className="text-[11.5px] text-inkMuted">{label}</div>
      <div className="num text-[15px] font-semibold mt-0.5">{value}</div>
    </div>
  );
}
