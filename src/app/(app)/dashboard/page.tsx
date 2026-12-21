import { createClient } from "@/lib/supabase/server";
import { Topbar } from "@/components/Topbar";
import { ShopKpiCards } from "@/components/ShopKpiCards";
import { loadShopKpi } from "@/lib/shop-kpi";
import Link from "next/link";
import { Icon } from "@/components/Icons";
import { loadNeedsAttention } from "@/lib/needs-attention";
import { DateRangePicker } from "@/components/DateRangePicker";
import { PulseBar } from "@/components/PulseBar";
import { EnableNotifications } from "@/components/EnableNotifications";
import { AnnouncementForm } from "@/components/AnnouncementForm";
import { resolveRange } from "@/lib/range";
import { fmtTHB, type Branch, type Employee } from "@/lib/types";

export const dynamic = "force-dynamic";


export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; period?: string; from?: string; to?: string }>;
}) {
  const sp = await searchParams;
  const branch = sp.branch || "all";
  const range = resolveRange(sp.period, sp.from, sp.to);
  const supabase = await createClient();

  const [
    { data: branches },
    { data: employeesAll },
    { data: openEntries },
    { kpi },
  ] = await Promise.all([
    supabase.from("branches").select("*").returns<Branch[]>(),
    supabase.from("employees").select("*").returns<Employee[]>(),
    supabase.from("time_entries").select("employee_id, branch_id").is("clock_out", null),
    loadShopKpi(supabase, branch, range),
  ]);

  const branchById = Object.fromEntries((branches ?? []).map((b) => [b.id, b]));
  const inBranch = (bid: string | null) =>
    branch === "all" || (bid ? branchById[bid]?.slug === branch : true);

  const employees = (employeesAll ?? []).filter(
    (e) => (branch === "all" || branchById[e.branch_id]?.slug === branch) && e.active !== false
  );
  const onShiftIds = new Set((openEntries ?? []).map((e: any) => e.employee_id));
  const onShift = employees.filter((e) => onShiftIds.has(e.id)).length;

  const revenue = kpi.revenue;
  const perBranch = new Map(
    (branches ?? []).map((b) => [b.id, kpi.branches.find((x) => x.slug === b.slug)?.revenue ?? 0])
  );

  const attention = await loadNeedsAttention(supabase, (branches ?? []) as Branch[], branch);

  const rangeLabel =
    range.preset === "today"
      ? "today"
      : range.preset === "month"
        ? "this month"
        : `${range.from} → ${range.to}`;

  return (
    <>
      <Topbar
        title="Overview"
        sub={`${branch === "all" ? "All branches" : (branches ?? []).find((b) => b.slug === branch)?.name} · ${rangeLabel}`}
        branch={branch}
      />
      <PulseBar />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        <EnableNotifications />
        <AnnouncementForm branches={(branches ?? []).map((b) => ({ slug: b.slug, name: b.name }))} />
        <DateRangePicker preset={range.preset} from={range.from} to={range.to} />

        <ShopKpiCards d={kpi} />

        <div className="flex items-baseline justify-between gap-2 mt-7 mb-3">
          <span className="text-[13px] uppercase tracking-wide text-inkMuted font-bold">Branches</span>
          <span className="text-[12.5px] text-inkMuted">
            Staff on shift now: <b className="text-ink">{onShift} / {employees.length}</b>
          </span>
        </div>
        <div className="grid gap-3.5 grid-cols-1 sm:grid-cols-2">
          {(branches ?? [])
            .filter((b) => branch === "all" || b.slug === branch)
            .map((b) => {
              const rev = perBranch.get(b.id) ?? 0;
              const staff = (employeesAll ?? []).filter(
                (e) => e.branch_id === b.id && onShiftIds.has(e.id)
              ).length;
              const share = revenue ? ((rev / revenue) * 100).toFixed(0) : "0";
              return (
                <div
                  key={b.id}
                  className="flex items-center gap-3 p-3.5 rounded-[9px]"
                  style={{ border: "1px solid var(--line)" }}
                >
                  <div className="w-1 self-stretch rounded" style={{ background: `var(--${b.slug})` }} />
                  <div className="flex-1">
                    <div className="font-semibold text-[13px]">{b.name}</div>
                    <div className="num text-[16px] mt-0.5">{fmtTHB(rev)}</div>
                    <div className="text-[11.5px] text-inkMuted mt-0.5">
                      {branch === "all" ? `${share}% of total · ` : ""}
                      {staff} staff on shift now
                    </div>
                  </div>
                </div>
              );
            })}
        </div>

        <div className="card mt-3.5">
          <div className="flex items-baseline justify-between gap-2 mb-1">
            <h3 className="font-display text-[15px] font-semibold">Needs attention</h3>
            <span className="text-[12px] text-inkMuted">checked every time you open this page</span>
          </div>
          {attention.length === 0 ? (
            <p className="text-[13px] m-0 py-2" style={{ color: "var(--good)" }}>
              ✓ All good: sales logged, cash matches, checklists done, nothing waiting.
            </p>
          ) : (
            attention.map((a, i) => (
              <div key={i} className="flex gap-2.5 py-3 items-start" style={{ borderTop: i ? "1px solid var(--line)" : undefined }}>
                <div
                  className="w-[26px] h-[26px] rounded-[8px] flex items-center justify-center flex-none"
                  style={
                    a.tone === "info"
                      ? { background: "var(--accent-soft)", color: "var(--accent)" }
                      : { background: `var(--${a.tone}-soft)`, color: `var(--${a.tone})` }
                  }
                >
                  <Icon name="warn" className="w-3.5 h-3.5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[13.5px] font-semibold">{a.title}</div>
                  {a.lines.map((l, j) => (
                    <div key={j} className="text-[12.5px] text-inkMuted mt-0.5">
                      {l}
                    </div>
                  ))}
                </div>
                <Link href={a.href} className="text-[12.5px] font-semibold whitespace-nowrap flex-none" style={{ color: "var(--accent)" }}>
                  {a.cta} ›
                </Link>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );
}
