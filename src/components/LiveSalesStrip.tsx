import { fmtTHB, type Branch } from "@/lib/types";

/**
 * The latest numbers straight from Silom, read by the nightly cron job
 * (src/app/api/cron/silom-sync/route.ts) since Silom has no live push of its
 * own; the staff's end-of-day log stands in when it is newer. Deliberately separate from the date-range charts
 * below it -- this ignores whatever period is selected and always shows the
 * latest snapshot per branch, because "what's happening right now" doesn't
 * have a date range.
 */
export function LiveSalesStrip({
  branches,
  latestByBranch,
}: {
  branches: Branch[];
  latestByBranch: Map<string, any>;
}) {
  const rows = branches
    .map((b) => ({ branch: b, snap: latestByBranch.get(b.id) }))
    .filter((r) => r.snap);

  // Nothing to show before the cron job has run for the first time -- fail
  // quiet rather than showing an empty "Live" card forever.
  if (rows.length === 0) return null;

  return (
    <div className="grid gap-3.5 grid-cols-1 sm:grid-cols-2 mb-3.5">
      {rows.map(({ branch, snap }) => (
        <div key={branch.id} className="card">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[12px] font-semibold uppercase tracking-wide text-inkMuted">
              {branch.name} · {snap.fromStaff ? "Staff end-of-day log" : "Live from Silom"}
            </div>
            <div className="flex items-center gap-1.5">
              <span
                className="w-[7px] h-[7px] rounded-full flex-none"
                style={{ background: "var(--good)" }}
              />
              <span className="text-[11.5px] text-inkMuted">
                {snap.fromStaff ? "logged" : "as of"} {formatAsOf(snap.captured_at)}
              </span>
            </div>
          </div>

          <div className="flex items-end gap-5 mt-2.5 flex-wrap">
            <div>
              <div className="num text-[24px] font-semibold">{fmtTHB(Number(snap.sales) || 0)}</div>
              <div className="text-[11.5px] text-inkMuted">{salesLabel(snap.saleDate ?? bangkokDay(snap.captured_at))}</div>
            </div>
            {snap.profit != null && (
              <div>
                <div className="num text-[16px] font-semibold" style={{ color: "var(--good)" }}>
                  {fmtTHB(Number(snap.profit) || 0)}
                </div>
                <div className="text-[11.5px] text-inkMuted">Profit</div>
              </div>
            )}
            {snap.bill_count != null && (
              <div>
                <div className="num text-[16px] font-semibold">{snap.bill_count}</div>
                <div className="text-[11.5px] text-inkMuted">Bills</div>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

const bangkokDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date(iso));

/** "Sales today", or the day the numbers are for once it's past midnight ("Sales Tue 22 Dec"). */
function salesLabel(day: string) {
  if (day === bangkokDay(new Date().toISOString())) return "Sales today";
  const d = new Date(`${day}T00:00:00Z`);
  return `Sales ${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}`;
}

/** "11:57 PM", with the day in front when it isn't today ("22 Dec, 11:57 PM"). */
function formatAsOf(iso: string) {
  const time = new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" });
  if (bangkokDay(iso) === bangkokDay(new Date().toISOString())) return time;
  const day = new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Bangkok" });
  return `${day}, ${time}`;
}
