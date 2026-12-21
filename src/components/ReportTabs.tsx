import Link from "next/link";

/**
 * One "Reports" place: the automatic daily/weekly reports and the monthly
 * owner report, switched with these tabs instead of two menu items.
 */
export function ReportTabs({ active }: { active: "auto" | "monthly" }) {
  const tab = (href: string, label: string, on: boolean) => (
    <Link
      href={href}
      className="px-4 py-2 text-[13px] font-semibold rounded-[9px]"
      style={on ? { background: "var(--accent)", color: "white" } : { color: "var(--ink-secondary)" }}
      aria-current={on ? "page" : undefined}
    >
      {label}
    </Link>
  );
  return (
    <div className="inline-flex gap-1 p-1 mb-4 rounded-[11px] border print:hidden" style={{ borderColor: "var(--line-strong)" }}>
      {tab("/reports", "Daily & weekly", active === "auto")}
      {tab("/report", "Monthly report", active === "monthly")}
    </div>
  );
}
