import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth-context";
import { ClockButton } from "@/components/ClockButton";
import { RefreshButton } from "@/components/RefreshButton";
import { StaffTasks, type OneOffTask } from "@/components/StaffTasks";
import { RequestForm } from "@/components/RequestForm";
import { ReceivedItemForm } from "@/components/ReceivedItemForm";
import { ReceivedItemsFeed } from "@/components/ReceivedItemsFeed";
import { PmsFrontDesk } from "@/components/PmsFrontDesk";
import { HostelStaysFeed } from "@/components/HostelStaysFeed";
import { BistroSalesForm } from "@/components/BistroSalesForm";
import { BistroSalesFeed } from "@/components/BistroSalesFeed";
import { StaffTabBar, STAFF_TABS, type StaffTab } from "@/components/StaffTabBar";
import { CurrencyRates } from "@/components/CurrencyRates";
import { CurrencyLogFeed } from "@/components/CurrencyLogFeed";
import { MaintenanceJobs } from "@/components/MaintenanceJobs";
import { InstallPrompt } from "@/components/InstallPrompt";
import { EnableNotifications } from "@/components/EnableNotifications";
import { MyShifts } from "@/components/MyShifts";
import { ShiftChecklists } from "@/components/ShiftChecklists";
import { getMyShiftChecklists } from "@/app/clock/shift-checklist-actions";
import { LineShareHost } from "@/components/ShareToLine";
import { ExpenseForm } from "@/components/ExpenseForm";
import { StockCount } from "@/components/StockCount";
import { getStockCountForm } from "@/app/clock/stock-actions";
import { listRecentExpenses } from "@/app/clock/expense-actions";
import { ShopSalesForm } from "@/components/ShopSalesForm";
import { getMyShopSales } from "@/app/clock/shop-sales-actions";
import { getMyShopScore } from "@/app/clock/target-actions";
import { TargetScoreboard } from "@/components/TargetScoreboard";
import { activeShift, type ShiftCode, type ShiftType } from "@/lib/shifts";
import { signOut } from "@/app/login/actions";
import {
  entryDurationMs,
  fmtDuration,
  fmtTimeBKK,
  fmtDateBKK,
  initials,
  type TimeEntry,
  type Approval,
  addDays,
} from "@/lib/types";

export const dynamic = "force-dynamic";

/** Today's date in Bangkok, as YYYY-MM-DD. */
function bangkokToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
}

/**
 * The staff-facing screen: clock in or out, then what they're meant to be
 * doing this shift. Deliberately one mobile-sized column — this is opened
 * on a phone, one-handed, during a shift.
 */
export default async function ClockPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const sp = await searchParams;
  const tab: StaffTab = STAFF_TABS.includes(sp.tab as StaffTab) ? (sp.tab as StaffTab) : "shift";
  const supabase = await createClient();
  const { userId, me } = await getAuthContext();
  if (!userId || !me) redirect("/login");
  // Owners/managers have no employee record to clock — send them to the dashboard.
  if (!me.employee_id) redirect("/dashboard");

  const today = bangkokToday();
  const bangkokHour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", hourCycle: "h23" }).format(new Date())
  );
  // Everything the screen needs, fetched at the same time rather than one
  // after another.
  const [
    shiftChecklists,
    expenses,
    stockForm,
    shopSales,
    shopScore,
    { data: employee },
    { data: entries },
    { data: tasksRaw },
    { data: myShiftRows },
    { data: shiftTypeRows },
    { data: branchRows },
    { data: myApprovals },
  ] = await Promise.all([
    getMyShiftChecklists(),
    tab === "stock" ? listRecentExpenses() : Promise.resolve({ branchName: "", branchSlug: "", items: [] }),
    tab === "stock" ? getStockCountForm() : Promise.resolve(null),
    tab === "shift" && !me.is_maintenance ? getMyShopSales() : Promise.resolve(null),
    tab === "shift" && !me.is_maintenance ? getMyShopScore() : Promise.resolve(null),
    supabase
      .from("employees")
      .select("id, full_name, role_title, branch_id, branch:branches(name, slug)")
      .eq("id", me.employee_id)
      .single(),
    supabase
      .from("time_entries")
      .select("*")
      .eq("employee_id", me.employee_id)
      .order("clock_in", { ascending: false })
      .limit(10)
      .returns<TimeEntry[]>(),
    // Tasks only show on the Shift tab, requests on Schedule.
    tab !== "shift"
      ? Promise.resolve({ data: [] as any[] })
      : supabase
      .from("tasks")
      .select("*")
      // Mine or open to anyone; still to do, or finished in the last 2 days
      // (so a tick doesn't vanish at once) -- not every task ever completed.
      .or(
        [`assigned_employee_id.eq.${me.employee_id}`, "assigned_employee_id.is.null"]
          .flatMap((who) => [`and(${who},completed_at.is.null)`, `and(${who},completed_at.gte.${addDays(today, -2)})`])
          .join(",")
      )
      .order("due_date", { ascending: true })
      .limit(200),
    supabase
      .from("shifts")
      .select("shift_date, shift_type, branch_id")
      .eq("employee_id", me.employee_id)
      .gte("shift_date", addDays(today, -1))
      .lte("shift_date", addDays(today, 6))
      .order("shift_date"),
    supabase.from("shift_types").select("*"),
    supabase.from("branches").select("*"),
    tab !== "schedule"
      ? Promise.resolve({ data: [] as Approval[] })
      : supabase
      .from("approvals")
      .select("*")
      .eq("requested_by", me.employee_id)
      .order("created_at", { ascending: false })
      .limit(8)
      .returns<Approval[]>(),
  ]);

  const open = (entries ?? []).find((e) => e.clock_out === null) ?? null;
  const past = (entries ?? []).filter((e) => e.clock_out !== null).slice(0, 7);

  const weekMs = past
    .filter((e) => Date.now() - new Date(e.clock_in).getTime() < 7 * 86400000)
    .reduce((sum, e) => sum + entryDurationMs(e), 0);

  const homeBranch = (employee as any)?.branch as { name: string; slug: string } | null;
  const myBranchId = (employee as any)?.branch_id;
  // The header shows where they're working NOW: the branch of the shift
  // they're rostered on right now, else where they clocked in, else their
  // home branch. (Managers often cover the other branch.)
  const liveShift = activeShift(
    ((myShiftRows ?? []) as { shift_date: string; shift_type: ShiftCode; branch_id: string }[]),
    (shiftTypeRows ?? []) as ShiftType[]
  );
  const workingBranchId = liveShift?.branch_id ?? (open as any)?.branch_id ?? myBranchId;
  const workingBranch = ((branchRows ?? []) as any[]).find((b) => b.id === workingBranchId);
  const branch: { name: string; slug: string } | null = workingBranch
    ? { name: workingBranch.name as string, slug: workingBranch.slug as string }
    : homeBranch;

  const myShifts = (myShiftRows ?? []) as {
    shift_date: string;
    shift_type: ShiftCode;
    branch_id: string;
  }[];
  const shiftTypes = (shiftTypeRows ?? []) as ShiftType[];

  const tasks: OneOffTask[] = (tasksRaw ?? [])
    // Branch scoping is only for the "open to whoever's on shift" tasks
    // (assigned_employee_id null) -- a task a manager assigned to THIS
    // person by name has to show up for them no matter what branch got
    // picked on the manager's task form, or it silently vanishes the
    // moment those two fields don't match.
    .filter((t: any) => t.assigned_employee_id === me.employee_id || !t.branch_id || t.branch_id === myBranchId)
    .map((t: any) => ({
      id: t.id,
      title: t.title,
      note: t.note,
      done: !!t.completed_at,
      due: t.due_date ? fmtDateBKK(t.due_date) : null,
      photoAttached: !!t.completion_photo_path,
    }));

  const checklistsDue =
    !!open && !("error" in shiftChecklists) && shiftChecklists.checklists.some((c) => !c.submission);
  const sectionTitle = (title: string, sub?: string) => (
    <div className="px-1">
      <h2 className="font-display text-[17px] font-semibold m-0">{title}</h2>
      {sub && <p className="text-[12px] text-inkMuted m-0 mt-0.5">{sub}</p>}
    </div>
  );

  return (
    <div className="min-h-screen flex justify-center px-4 pt-8" style={{ background: "var(--bg)", paddingBottom: 96 }}>
      <LineShareHost />
      <div className="w-full max-w-sm flex flex-col gap-5">
        <div className="flex items-center gap-3">
          <div
            className="w-11 h-11 rounded-full flex items-center justify-center text-white text-[15px] font-semibold flex-none"
            style={{ background: `linear-gradient(155deg, var(--${branch?.slug ?? "accent"}), #1a3d2b)` }}
          >
            {initials(employee?.full_name ?? me.full_name)}
          </div>
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-[15px] truncate">
              {employee?.full_name ?? me.full_name}
            </div>
            <div className="text-[12px] text-inkMuted truncate">
              {employee?.role_title}
              {branch?.name ? ` · ${branch.name}` : ""}
            </div>
          </div>
          {/* Managers who also work shifts get back to the management pages here. */}
          {(me.role === "manager" || me.role === "owner") && (
            <Link
              href="/dashboard"
              className="text-[12px] font-semibold rounded-full px-3 py-1.5 flex-none"
              style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
            >
              Management
            </Link>
          )}
          <RefreshButton />
          <form action={signOut}>
            <button type="submit" className="text-[12px] text-inkMuted underline">
              Sign out
            </button>
          </form>
        </div>

        {tab === "shift" && (
          <>
            <div className="card flex flex-col items-center gap-4 py-8">
              <ClockButton isOpen={!!open} clockInAt={open?.clock_in ?? null} />
              {open && <p className="text-[12px] text-inkMuted">Started at {fmtTimeBKK(open.clock_in)}</p>}
            </div>

            {shopScore && <TargetScoreboard score={shopScore} compact />}

            <InstallPrompt />
            <EnableNotifications />

            {/* Tasks only appear once they're actually on shift — otherwise the
                screen nags people about work on their day off. */}
            {open ? (
              <StaffTasks
                tasks={tasks}
                hideEmptyMessage={
                  !("error" in shiftChecklists) && shiftChecklists.checklists.some((c) => !c.submission)
                }
              />
            ) : (
              (tasks.length > 0 ||
                (!("error" in shiftChecklists) && shiftChecklists.checklists.length > 0)) && (
                <div className="card">
                  <p className="text-[13px] text-inkMuted">
                    Clock in to see your tasks and shift checklists.
                  </p>
                </div>
              )
            )}

            {open && "error" in shiftChecklists && (
              <div
                className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium"
                style={{ background: "var(--critical-soft)", color: "var(--critical)" }}
              >
                Couldn&apos;t load the shift checklists: {shiftChecklists.error}
              </div>
            )}
            {open && !("error" in shiftChecklists) && !shiftChecklists.shift && (
              <div className="card">
                <p className="text-[13px] text-inkMuted m-0">
                  No shift checklists — you&apos;re not on the roster for a shift right now. Checklists follow
                  the Schedule: ask a manager to add you to this shift, then they appear here.
                </p>
              </div>
            )}
            {open && !("error" in shiftChecklists) && <ShiftChecklists data={shiftChecklists} />}

            {/* End-of-day sales: whoever is on shift logs the Silom totals,
                the counted cash and a photo of the report. */}
            {open && shopSales && !shopSales.ok && (
              <div
                className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium"
                style={{ background: "var(--critical-soft)", color: "var(--critical)" }}
              >
                Couldn&apos;t load the end-of-day sales: {shopSales.error}
              </div>
            )}
            {open && shopSales?.ok && (
              <ShopSalesForm
                branchName={shopSales.branchName}
                today={today}
                bangkokHour={bangkokHour}
                recent={shopSales.recent}
              />
            )}
          </>
        )}

        {tab === "schedule" && (
          <>
            {sectionTitle("Your schedule", "Next 7 days")}
            <MyShifts
              shifts={myShifts.filter((s) => s.shift_date >= today)}
              types={shiftTypes}
              branches={(branchRows ?? []) as any}
              today={today}
            />
            <div className="card">
              <div className="flex items-baseline justify-between mb-3">
                <h2 className="font-display text-[15px] font-semibold">Recent shifts</h2>
                <span className="text-[12px] text-inkMuted">{fmtDuration(weekMs)} this week</span>
              </div>
              {past.length === 0 ? (
                <p className="text-[13px] text-inkMuted">No completed shifts yet.</p>
              ) : (
                <div className="flex flex-col">
                  {past.map((e) => (
                    <div
                      key={e.id}
                      className="flex items-center justify-between py-2.5 text-[13px]"
                      style={{ borderTop: "1px solid var(--line)" }}
                    >
                      <span className="text-inkSecondary">{fmtDateBKK(e.clock_in)}</span>
                      <span className="text-inkMuted text-[12px]">
                        {fmtTimeBKK(e.clock_in)} – {e.clock_out ? fmtTimeBKK(e.clock_out) : "—"}
                      </span>
                      <span className="num font-semibold">{fmtDuration(entryDurationMs(e))}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <RequestForm mine={myApprovals ?? []} />
          </>
        )}

        {tab === "currency" &&
          (me.is_maintenance ? (
            <MaintenanceJobs />
          ) : (
            <>
              <CurrencyRates />
              <CurrencyLogFeed />
            </>
          ))}

        {tab === "stock" && (
          <>
            {"error" in expenses ? (
              <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
                Couldn&apos;t load expenses: {expenses.error}
              </div>
            ) : (
              <ExpenseForm today={today} minDate={addDays(today, -7)} branchName={expenses.branchName} branchSlug={expenses.branchSlug} recent={expenses.items} />
            )}
            {stockForm && "error" in stockForm ? (
              <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
                Couldn&apos;t load the stock count: {stockForm.error}
              </div>
            ) : stockForm ? (
              <StockCount form={stockForm} />
            ) : null}
            <ReceivedItemForm />
            {sectionTitle("Received & low stock", "Photo history, all branches")}
            <ReceivedItemsFeed />
          </>
        )}

        {tab === "hostel" && (
          <>
            {sectionTitle("Hostel", "Guest check-in & log")}
            <PmsFrontDesk />
            <HostelStaysFeed />
          </>
        )}

        {tab === "bistro" && (
          <>
            {sectionTitle("Bistro", "End-of-day sales")}
            <BistroSalesForm />
            <BistroSalesFeed />
          </>
        )}
      </div>
      <StaffTabBar active={tab} isMaintenance={!!me.is_maintenance} shiftBadge={checklistsDue} />
    </div>
  );
}
