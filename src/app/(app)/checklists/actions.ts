"use server";

import { requireManager } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { computeChecklistKpi, type EmployeeKpi, type RosteredShift, type SubmissionLite } from "@/lib/checklist-kpi";
import type { ShiftCode, ShiftType } from "@/lib/shifts";

export type KpiRow = EmployeeKpi & { name: string; branchName: string };

export type RecentSubmission = {
  id: string;
  checklistTitle: string;
  branchName: string;
  shiftDate: string;
  shiftCode: ShiftCode;
  byName: string;
  ticked: number;
  total: number;
  onTime: boolean;
  submittedAt: string;
  note: string | null;
  photoUrl: string | null;
};

export type ChecklistBoard =
  | {
      kpi: KpiRow[];
      recent: RecentSubmission[];
      /** Per branch, today's anchor date, which checklists are in per shift. */
      today: TodayBoard;
    }
  | { error: string };

export type TodayBoard = {
  branchId: string;
  branchName: string;
  branchSlug: string;
  date: string;
  shifts: { code: ShiftCode; done: string[]; missing: string[] }[];
}[];

function bangkokToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
}

function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  const start = `${y}-${String(m).padStart(2, "0")}-01`;
  const next = new Date(Date.UTC(y, m, 1));
  const end = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-01`;
  return { start, end };
}

/** Monthly KPI per person, today's shift board, and the latest photos. Managers only. */
export async function loadChecklistBoard(month: string): Promise<ChecklistBoard> {
  const guard = await requireManager("checklists.board");
  if (!guard.ok) return { error: guard.error };

  const admin = createAdminClient();
  const { start, end } = monthRange(month);
  const today = bangkokToday();

  const [{ data: lists }, { data: shiftRows }, { data: subRows }, { data: types }, { data: branches }, { data: emps }] =
    await Promise.all([
      admin.from("shift_checklists").select("id, title, sort_order").eq("org_id", guard.orgId).eq("active", true).order("sort_order"),
      admin.from("shifts").select("employee_id, branch_id, shift_date, shift_type").eq("org_id", guard.orgId).gte("shift_date", start).lt("shift_date", end),
      admin
        .from("shift_checklist_submissions")
        .select("id, branch_id, checklist_id, shift_anchor_date, shift_code, submitted_by_name, ticked_item_ids, total_items, photo_path, note, on_time, submitted_at")
        .eq("org_id", guard.orgId)
        .gte("shift_anchor_date", start)
        .lt("shift_anchor_date", end)
        .order("submitted_at", { ascending: false }),
      admin.from("shift_types").select("*").eq("org_id", guard.orgId),
      admin.from("branches").select("id, name, slug").eq("org_id", guard.orgId),
      admin.from("employees").select("id, full_name, branch_id").eq("org_id", guard.orgId),
    ]);

  const checklists = (lists ?? []) as { id: string; title: string }[];
  const branchName = new Map((branches ?? []).map((b: any) => [b.id as string, b.name as string]));
  const titleOf = new Map(checklists.map((c) => [c.id, c.title]));

  const subs: SubmissionLite[] = (subRows ?? []).map((s: any) => ({
    branch_id: s.branch_id,
    checklist_id: s.checklist_id,
    shift_anchor_date: s.shift_anchor_date,
    shift_code: s.shift_code,
    ticked: (s.ticked_item_ids as string[]).length,
    total: s.total_items,
    submitted_at: s.submitted_at,
  }));

  const kpiMap = computeChecklistKpi({
    shifts: (shiftRows ?? []) as RosteredShift[],
    submissions: subs,
    shiftTypes: (types ?? []) as ShiftType[],
    checklistIds: checklists.map((c) => c.id),
  });

  const empById = new Map((emps ?? []).map((e: any) => [e.id as string, e]));
  const kpi: KpiRow[] = Array.from(kpiMap.values())
    .map((k) => {
      const e: any = empById.get(k.employeeId);
      return { ...k, name: (e?.full_name as string) ?? "Unknown", branchName: branchName.get(e?.branch_id) ?? "" };
    })
    .sort((a, b) => b.score - a.score);

  // Latest 30 submissions with short-lived photo links (bucket is private).
  const recent: RecentSubmission[] = await Promise.all(
    (subRows ?? []).slice(0, 30).map(async (s: any) => {
      const { data: signed } = await admin.storage.from("checklist-photos").createSignedUrl(s.photo_path as string, 60 * 30);
      return {
        id: s.id as string,
        checklistTitle: titleOf.get(s.checklist_id) ?? "Checklist",
        branchName: branchName.get(s.branch_id) ?? "",
        shiftDate: s.shift_anchor_date as string,
        shiftCode: s.shift_code as ShiftCode,
        byName: s.submitted_by_name as string,
        ticked: (s.ticked_item_ids as string[]).length,
        total: s.total_items as number,
        onTime: s.on_time as boolean,
        submittedAt: s.submitted_at as string,
        note: (s.note as string) ?? null,
        photoUrl: signed?.signedUrl ?? null,
      };
    })
  );

  const board = buildTodayBoard({
    today,
    shiftRows: (shiftRows ?? []) as { branch_id: string; shift_date: string; shift_type: ShiftCode }[],
    subRows: (subRows ?? []) as { branch_id: string; checklist_id: string; shift_anchor_date: string; shift_code: string }[],
    branches: (branches ?? []) as { id: string; name: string; slug: string }[],
    checklists,
  });

  return { kpi, recent, today: board };
}

/** Today's per-branch, per-shift checklist status. Only shifts someone is rostered on appear. */
function buildTodayBoard(input: {
  today: string;
  shiftRows: { branch_id: string; shift_date: string; shift_type: ShiftCode }[];
  subRows: { branch_id: string; checklist_id: string; shift_anchor_date: string; shift_code: string }[];
  branches: { id: string; name: string; slug: string }[];
  checklists: { id: string; title: string }[];
}): TodayBoard {
  const { today, shiftRows, subRows, branches, checklists } = input;
  const order: ShiftCode[] = ["open", "mid", "close"];
  const todayShifts = shiftRows.filter((s) => s.shift_date === today);
  return branches.map((b) => {
    const codes = new Set(todayShifts.filter((s) => s.branch_id === b.id).map((s) => s.shift_type));
    return {
      branchId: b.id,
      branchName: b.name,
      branchSlug: b.slug,
      date: today,
      shifts: order
        .filter((c) => codes.has(c))
        .map((code) => {
          const doneIds = new Set(
            subRows
              .filter((s) => s.branch_id === b.id && s.shift_anchor_date === today && s.shift_code === code)
              .map((s) => s.checklist_id)
          );
          return {
            code,
            done: checklists.filter((c) => doneIds.has(c.id)).map((c) => c.title),
            missing: checklists.filter((c) => !doneIds.has(c.id)).map((c) => c.title),
          };
        }),
    };
  });
}

/** Just today's board, for the Tasks page. Managers only. */
export async function loadTodayChecklists(): Promise<{ today: TodayBoard; checklistCount: number } | { error: string }> {
  const guard = await requireManager("checklists.today");
  if (!guard.ok) return { error: guard.error };

  const admin = createAdminClient();
  const today = bangkokToday();
  const [{ data: lists }, { data: shiftRows }, { data: subRows }, { data: branches }] = await Promise.all([
    admin.from("shift_checklists").select("id, title, sort_order").eq("org_id", guard.orgId).eq("active", true).order("sort_order"),
    admin.from("shifts").select("branch_id, shift_date, shift_type").eq("org_id", guard.orgId).eq("shift_date", today),
    admin
      .from("shift_checklist_submissions")
      .select("branch_id, checklist_id, shift_anchor_date, shift_code")
      .eq("org_id", guard.orgId)
      .eq("shift_anchor_date", today),
    admin.from("branches").select("id, name, slug").eq("org_id", guard.orgId),
  ]);

  const checklists = (lists ?? []) as { id: string; title: string }[];
  return {
    checklistCount: checklists.length,
    today: buildTodayBoard({
      today,
      shiftRows: (shiftRows ?? []) as any,
      subRows: (subRows ?? []) as any,
      branches: (branches ?? []) as any,
      checklists,
    }),
  };
}
