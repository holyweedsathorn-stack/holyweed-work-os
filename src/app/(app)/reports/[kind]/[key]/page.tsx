import Link from "next/link";
import { notFound } from "next/navigation";
import { Topbar } from "@/components/Topbar";
import { PeriodReportView } from "@/components/PeriodReportView";
import { buildPeriodReport, periodFor, REPORT_KIND_LABEL } from "@/lib/period-report";
import { currentOrgId } from "../../org";

export const dynamic = "force-dynamic";

export default async function PeriodReportPage({ params }: { params: Promise<{ kind: string; key: string }> }) {
  const { kind, key } = await params;
  const period = periodFor(kind, key);
  if (!period) notFound();
  const orgId = await currentOrgId();
  const report = await buildPeriodReport(orgId, period);

  return (
    <>
      <Topbar title={REPORT_KIND_LABEL[period.kind]} sub={period.label} branch="all" />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16 max-w-[1100px]">
        <Link href="/reports" className="text-[12.5px] font-semibold inline-block mb-3" style={{ color: "var(--accent)" }}>
          ← All reports
        </Link>
        <PeriodReportView report={report} />
      </div>
    </>
  );
}
