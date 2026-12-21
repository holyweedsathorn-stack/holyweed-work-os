import Link from "next/link";
import { Topbar } from "@/components/Topbar";
import { ReportTabs } from "@/components/ReportTabs";
import { PeriodReportView } from "@/components/PeriodReportView";
import { buildPeriodReport, periodFor, recentPeriods, latestPeriods } from "@/lib/period-report";
import { currentOrgId } from "./org";

export const dynamic = "force-dynamic";

/**
 * Daily, weekly and monthly reports. Owners and managers get a push
 * notification when each one is ready (08:00 Bangkok); this page lists the
 * recent ones and shows yesterday's.
 */
export default async function ReportsPage() {
  const orgId = await currentOrgId();
  const recent = recentPeriods();
  const yesterday = periodFor("daily", latestPeriods().daily)!;
  const report = await buildPeriodReport(orgId, yesterday);

  const group = (title: string, kind: "daily" | "weekly" | "monthly", keys: string[]) => (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold mb-2">{title}</h3>
      <div className="flex flex-col">
        {keys.map((k) => {
          const p = periodFor(kind, k)!;
          return (
            <Link
              key={k}
              href={`/reports/${kind}/${k}`}
              className="py-2 text-[13px] font-semibold flex justify-between"
              style={{ borderTop: "1px solid var(--line)", color: "var(--accent)" }}
            >
              <span>{p.label}</span>
              <span>→</span>
            </Link>
          );
        })}
      </div>
    </div>
  );

  return (
    <>
      <Topbar title="Reports" sub="Daily, weekly and monthly, sent to owners and managers at 08:00" branch="all" />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        <ReportTabs active="auto" />
        <div className="grid gap-3.5 items-start grid-cols-1 lg:grid-cols-[2fr_1fr]">
          <PeriodReportView report={report} />
          <div className="flex flex-col gap-3.5">
            {group("Daily", "daily", recent.daily)}
            {group("Weekly", "weekly", recent.weekly)}
            {group("Monthly", "monthly", recent.monthly)}
          </div>
        </div>
      </div>
    </>
  );
}
