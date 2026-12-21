import { createAdminClient } from "@/lib/supabase/admin";
import { requireManager } from "@/lib/guard";
import { Topbar } from "@/components/Topbar";
import { ComplianceManager } from "@/components/ComplianceManager";
import { bangkokToday } from "@/lib/types";
import { DUE_SOON_DAYS, REMIND_DAYS, daysLeft, type ComplianceItem } from "@/lib/compliance";

export const dynamic = "force-dynamic";

/** Licences, permits and staff documents that expire, with reminders before they do. */
export default async function CompliancePage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const sp = await searchParams;
  const branch = sp.branch || "all";
  const guard = await requireManager("compliance.view");
  if (!guard.ok) {
    return (
      <>
        <Topbar title="Compliance" sub="" branch={branch} />
        <p className="p-7 text-[13px] text-inkMuted">{guard.error}</p>
      </>
    );
  }

  const admin = createAdminClient();
  const today = bangkokToday();
  const [{ data: rows, error }, { data: branches }, { data: employees }] = await Promise.all([
    admin
      .from("compliance_items")
      .select("id, name, category, branch_id, employee_id, reference, expires_on, notes, last_reminded_on, archived")
      .eq("org_id", guard.orgId)
      .order("expires_on"),
    admin.from("branches").select("id, name, slug").eq("org_id", guard.orgId).order("name"),
    admin.from("employees").select("id, full_name, branch_id").eq("org_id", guard.orgId).eq("active", true).order("full_name"),
  ]);

  if (error?.message?.includes("does not exist")) {
    return (
      <>
        <Topbar title="Compliance" sub="Licences and permits" branch={branch} />
        <div className="card m-7">
          <p className="text-[13px] m-0">
            Run migration <b>0066_compliance.sql</b> in Supabase to turn this on.
          </p>
        </div>
      </>
    );
  }

  const shop = (branches ?? []).find((b: any) => b.slug === branch) as { id: string } | undefined;
  const staffAt = new Map(((employees ?? []) as any[]).map((e) => [e.id, e.branch_id as string | null]));
  // With a shop picked: that shop's items, its staff's documents and business-wide ones.
  const inScope = (r: any) => !shop || r.branch_id === shop.id || (r.employee_id && staffAt.get(r.employee_id) === shop.id) || (!r.branch_id && !r.employee_id);
  const all = ((rows ?? []) as (ComplianceItem & { archived: boolean })[]).filter(inScope);
  const active = all.filter((r) => !r.archived);
  const expired = active.filter((r) => daysLeft(r.expires_on, today) < 0).length;
  const soon = active.filter((r) => {
    const d = daysLeft(r.expires_on, today);
    return d >= 0 && d <= DUE_SOON_DAYS;
  }).length;

  return (
    <>
      <Topbar title="Compliance" sub="Licences, permits and staff documents that expire" branch={branch} />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        <div className="grid gap-3.5 grid-cols-3">
          <Kpi label="Expired" value={expired} color={expired ? "var(--critical)" : undefined} />
          <Kpi label={`Due in ${DUE_SOON_DAYS} days`} value={soon} color={soon ? "var(--warning)" : undefined} />
          <Kpi label="Tracked" value={active.length} />
        </div>
        <div className="card mt-3.5">
          <h3 className="font-display text-[15px] font-semibold mb-1">Licences & documents</h3>
          <p className="text-[12px] text-inkMuted mb-3">
            Managers get a notification {REMIND_DAYS.join(", ")} days before each expiry, on the day, and weekly while it stays expired. When something is
            renewed, press Renewed and enter the new expiry date: reminders start again from there.
          </p>
          <ComplianceManager
            items={active}
            archived={all.filter((r) => r.archived)}
            branches={((branches ?? []) as any[]).map((b) => ({ id: b.id, name: b.name }))}
            employees={((employees ?? []) as any[]).map((e) => ({ id: e.id, name: e.full_name }))}
            today={today}
          />
        </div>
      </div>
    </>
  );
}

function Kpi({ label, value, color }: { label: string; value: number; color?: string }) {
  return (
    <div className="card">
      <div className="text-[12px] text-inkMuted">{label}</div>
      <div className="num text-[24px] font-semibold mt-1" style={{ color }}>
        {value}
      </div>
    </div>
  );
}
