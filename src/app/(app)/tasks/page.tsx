import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireManager } from "@/lib/guard";
import { Topbar } from "@/components/Topbar";
import Link from "next/link";
import { TaskManager } from "@/components/TaskManager";
import type { Branch, Employee } from "@/lib/types";
import { loadTodayChecklists } from "@/app/(app)/checklists/actions";

export const dynamic = "force-dynamic";

const SHIFT_LABEL = { open: "Open", mid: "Mid", close: "Close" } as const;

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const sp = await searchParams;
  const branch = sp.branch || "all";
  const supabase = await createClient();

  const [{ data: branches }, { data: employees }, { data: tasks }, checklistData] = await Promise.all([
    supabase.from("branches").select("*").returns<Branch[]>(),
    supabase.from("employees").select("*").order("full_name").returns<Employee[]>(),
    supabase.from("tasks").select("*").order("created_at", { ascending: false }),
    loadTodayChecklists(),
  ]);

  const branchById = Object.fromEntries((branches ?? []).map((b) => [b.id, b]));

  const inBranch = (bid: string | null) =>
    branch === "all" || !bid || branchById[bid]?.slug === branch;

  const scopedTasksRaw = (tasks ?? []).filter((t: any) => inBranch(t.branch_id));

  // Signed URLs for any completed tasks that have a photo attached. Private
  // bucket, so this goes through the admin client, gated on requireManager()
  // in code — this page is already manager-only via the (app) layout, but
  // the admin client's own convention is to prove the role again here too.
  const photoGuard = await requireManager("tasks.viewCompletionPhotos");
  const photoUrlById = new Map<string, string>();
  if (photoGuard.ok) {
    const admin = createAdminClient();
    const withPhotos = scopedTasksRaw.filter((t: any) => t.completion_photo_path);
    await Promise.all(
      withPhotos.map(async (t: any) => {
        const { data: signed } = await admin.storage
          .from("task-photos")
          .createSignedUrl(t.completion_photo_path as string, 60 * 10);
        if (signed?.signedUrl) photoUrlById.set(t.id, signed.signedUrl);
      })
    );
  }

  const scopedTasks = scopedTasksRaw.map((t: any) => ({
    ...t,
    photoUrl: photoUrlById.get(t.id) ?? null,
  }));

  // Today's shift checklists (the four photo-proof lists), scoped to the branch filter.
  const board =
    "error" in checklistData ? [] : checklistData.today.filter((b) => branch === "all" || b.branchSlug === branch);
  const shiftSlots = board.flatMap((b) => b.shifts);
  const checklistsIn = shiftSlots.reduce((n, s) => n + s.done.length, 0);
  const checklistsExpected = shiftSlots.reduce((n, s) => n + s.done.length + s.missing.length, 0);
  const openTasks = scopedTasks.filter((t: any) => !t.completed_at).length;

  return (
    <>
      <Topbar title="Tasks" sub="Shift checklists and assigned jobs" branch={branch} />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        <div className="grid gap-3.5 mb-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
          <div className="card">
            <div className="text-[12px] font-semibold uppercase tracking-wide text-inkMuted">
              Checklists in today
            </div>
            <div className="num text-[27px] font-semibold mt-2">
              {checklistsIn} <span className="text-[15px] text-inkMuted">/ {checklistsExpected}</span>
            </div>
          </div>
          <div className="card">
            <div className="text-[12px] font-semibold uppercase tracking-wide text-inkMuted">
              Still missing today
            </div>
            <div className="num text-[27px] font-semibold mt-2">{checklistsExpected - checklistsIn}</div>
          </div>
          <div className="card">
            <div className="text-[12px] font-semibold uppercase tracking-wide text-inkMuted">
              Open tasks
            </div>
            <div className="num text-[27px] font-semibold mt-2">{openTasks}</div>
          </div>
        </div>

        <div className="card mb-3.5">
          <div className="flex items-baseline justify-between mb-1 gap-3 flex-wrap">
            <h3 className="font-display text-[15px] font-semibold">Shift checklists — today</h3>
            <Link href="/checklists" className="text-[12.5px] font-semibold" style={{ color: "var(--accent)" }}>
              Photos &amp; KPI →
            </Link>
          </div>
          <p className="text-[12px] text-inkMuted mb-3">
            {"error" in checklistData
              ? checklistData.error
              : `Staff tick these on the clock screen and attach a photo, once per shift. ${checklistData.checklistCount} checklists per shift.`}
          </p>
          {board.every((b) => b.shifts.length === 0) ? (
            <p className="text-[13px] text-inkMuted m-0">No one is rostered today, so nothing is due.</p>
          ) : (
            <div className="grid gap-3 grid-cols-1 md:grid-cols-2">
              {board
                .filter((b) => b.shifts.length > 0)
                .map((b) => (
                  <div key={b.branchId}>
                    <div className="text-[12px] font-bold text-inkMuted mb-1.5">{b.branchName.toUpperCase()}</div>
                    {b.shifts.map((s) => (
                      <div key={s.code} className="text-[13px] py-1.5" style={{ borderTop: "1px solid var(--line)" }}>
                        <span className="font-semibold">{SHIFT_LABEL[s.code]}</span>
                        <span className="text-inkMuted">
                          {" "}
                          — {s.done.length} of {s.done.length + s.missing.length} in
                        </span>
                        {s.missing.length > 0 && (
                          <div className="text-[12px]" style={{ color: "var(--critical)" }}>
                            Missing: {s.missing.join(", ")}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
            </div>
          )}
        </div>

        <TaskManager
          branches={branches ?? []}
          employees={employees ?? []}
          tasks={scopedTasks}
        />
      </div>
    </>
  );
}
