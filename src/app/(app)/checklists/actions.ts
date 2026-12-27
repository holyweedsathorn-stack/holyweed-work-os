"use server";

import { addDays } from "@/lib/types";
import { revalidatePath } from "next/cache";
import { getAuthContext } from "@/lib/auth-context";
import { requireManager } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkTaskPhoto, toImage } from "@/lib/photo-check";
import { referencePathFor } from "@/lib/reference-photo";
import { computeChecklistKpi, type ClockInLite, type EmployeeKpi, type RosteredShift, type SubmissionLite } from "@/lib/checklist-kpi";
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
  notNeeded: number;
  total: number;
  onTime: boolean;
  submittedAt: string;
  note: string | null;
  /**
   * How many photos the submission has. They are loaded only when a manager
   * opens them (loadSubmissionPhotos): showing every photo of the last 30
   * submissions on each page load was most of the storage traffic.
   */
  photoCount: number;
  /** Photos the AI rejected 3 times that were sent anyway — for a manager to check. */
  aiFlagged: { task: string; reason: string; url: string | null }[];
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

const SHIFT_CODES: ShiftCode[] = ["open", "mid", "close"];

type ChecklistShifts = { id: string; title: string; shifts: Set<ShiftCode> };

/** Active checklists in order, each with the shifts it has at least one active task on. */
async function loadChecklistShifts(orgId: string): Promise<ChecklistShifts[]> {
  const admin = createAdminClient();
  const [{ data: lists }, { data: items }] = await Promise.all([
    admin.from("shift_checklists").select("id, title, sort_order").eq("org_id", orgId).eq("active", true).order("sort_order"),
    admin.from("shift_checklist_items").select("checklist_id, shifts").eq("org_id", orgId).eq("active", true),
  ]);
  return (lists ?? []).map((l: any) => {
    const shifts = new Set<ShiftCode>();
    for (const it of (items ?? []) as { checklist_id: string; shifts: string[] | null }[]) {
      if (it.checklist_id !== l.id) continue;
      for (const c of it.shifts ?? SHIFT_CODES) if ((SHIFT_CODES as string[]).includes(c)) shifts.add(c as ShiftCode);
    }
    return { id: l.id as string, title: l.title as string, shifts };
  });
}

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

  const [checklists, { data: shiftRows }, { data: subRows }, { data: types }, { data: branches }, { data: emps }, { data: clockRows }] =
    await Promise.all([
      loadChecklistShifts(guard.orgId),
      admin.from("shifts").select("employee_id, branch_id, shift_date, shift_type").eq("org_id", guard.orgId).gte("shift_date", start).lt("shift_date", end),
      loadSubmissions(guard.orgId, start, end),
      admin.from("shift_types").select("*").eq("org_id", guard.orgId),
      admin.from("branches").select("id, name, slug").eq("org_id", guard.orgId),
      admin.from("employees").select("id, full_name, branch_id").eq("org_id", guard.orgId),
      // A day either side: a shift's clock-in can fall on the neighbouring date.
      admin
        .from("time_entries")
        .select("employee_id, clock_in")
        .eq("org_id", guard.orgId)
        .gte("clock_in", `${addDays(start, -1)}T00:00:00+07:00`)
        .lt("clock_in", `${addDays(end, 1)}T00:00:00+07:00`),
    ]);

  const branchName = new Map((branches ?? []).map((b: any) => [b.id as string, b.name as string]));
  const titleOf = new Map(checklists.map((c) => [c.id, c.title]));

  const subs: SubmissionLite[] = (subRows ?? []).map((s: any) => ({
    branch_id: s.branch_id,
    checklist_id: s.checklist_id,
    shift_anchor_date: s.shift_anchor_date,
    shift_code: s.shift_code,
    ticked: (s.ticked_item_ids as string[]).length,
    notNeeded: ((s.not_needed_item_ids as string[]) ?? []).length,
    total: s.total_items,
    submitted_at: s.submitted_at,
  }));

  const kpiMap = computeChecklistKpi({
    shifts: (shiftRows ?? []) as RosteredShift[],
    submissions: subs,
    clockIns: (clockRows ?? []) as ClockInLite[],
    shiftTypes: (types ?? []) as ShiftType[],
    checklists,
  });

  const empById = new Map((emps ?? []).map((e: any) => [e.id as string, e]));
  const kpi: KpiRow[] = Array.from(kpiMap.values())
    .map((k) => {
      const e: any = empById.get(k.employeeId);
      return { ...k, name: (e?.full_name as string) ?? "Unknown", branchName: branchName.get(e?.branch_id) ?? "" };
    })
    .sort((a, b) => b.score - a.score);

  const flaggedIds = Array.from(
    new Set((subRows ?? []).slice(0, 30).flatMap((s: any) => Object.keys((s.ai_flagged ?? {}) as Record<string, string>)))
  );
  const { data: flaggedItems } = flaggedIds.length
    ? await admin.from("shift_checklist_items").select("id, title").in("id", flaggedIds)
    : { data: [] as { id: string; title: string }[] };
  const taskTitle = new Map((flaggedItems ?? []).map((i: any) => [i.id as string, i.title as string]));

  // Latest 30 submissions. Photos load on request; only the few the AI
  // flagged get a link up front (a link downloads nothing until it's tapped).
  const recent: RecentSubmission[] = await Promise.all(
    (subRows ?? []).slice(0, 30).map(async (s: any) => {
      const paths = photoPathsOf(s);
      const flaggedPaths = Object.keys((s.ai_flagged ?? {}) as Record<string, string>)
        .map((itemId) => ((s.item_photos ?? {}) as Record<string, string>)[itemId])
        .filter((p): p is string => !!p);
      const { data: signed } = flaggedPaths.length
        ? await admin.storage.from("checklist-photos").createSignedUrls(flaggedPaths, 60 * 30)
        : { data: [] as { signedUrl: string | null }[] };
      return {
        id: s.id as string,
        checklistTitle: titleOf.get(s.checklist_id) ?? "Checklist",
        branchName: branchName.get(s.branch_id) ?? "",
        shiftDate: s.shift_anchor_date as string,
        shiftCode: s.shift_code as ShiftCode,
        byName: s.submitted_by_name as string,
        ticked: (s.ticked_item_ids as string[]).length,
        notNeeded: ((s.not_needed_item_ids as string[]) ?? []).length,
        total: s.total_items as number,
        onTime: s.on_time as boolean,
        submittedAt: s.submitted_at as string,
        note: (s.note as string) ?? null,
        photoCount: paths.length,
        aiFlagged: Object.entries((s.ai_flagged ?? {}) as Record<string, string>).map(([itemId, reason]) => {
          const path = ((s.item_photos ?? {}) as Record<string, string>)[itemId];
          const i = path ? flaggedPaths.indexOf(path) : -1;
          return { task: taskTitle.get(itemId) ?? "A task", reason, url: i >= 0 ? (signed ?? [])[i]?.signedUrl ?? null : null };
        }),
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
  checklists: ChecklistShifts[];
}): TodayBoard {
  const { today, shiftRows, subRows, branches, checklists } = input;
  const order = SHIFT_CODES;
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
          const due = checklists.filter((c) => c.shifts.has(code));
          return {
            code,
            done: due.filter((c) => doneIds.has(c.id)).map((c) => c.title),
            missing: due.filter((c) => !doneIds.has(c.id)).map((c) => c.title),
          };
        }),
    };
  });
}

/** Just today's board (or another day's), for the Tasks page and the Overview. Managers only. */
export async function loadTodayChecklists(
  date?: string
): Promise<{ today: TodayBoard; checklistCount: number } | { error: string }> {
  // Staff who open a manager page are sent to the clock screen by the layout, but the page
  // starts loading at the same time: answer them quietly instead of logging a refusal.
  if ((await getAuthContext()).me?.role === "staff") return { error: "Only owners and managers can do that." };
  const guard = await requireManager("checklists.today");
  if (!guard.ok) return { error: guard.error };

  const admin = createAdminClient();
  const today = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : bangkokToday();
  const [checklists, { data: shiftRows }, { data: subRows }, { data: branches }] = await Promise.all([
    loadChecklistShifts(guard.orgId),
    admin.from("shifts").select("branch_id, shift_date, shift_type").eq("org_id", guard.orgId).eq("shift_date", today),
    admin
      .from("shift_checklist_submissions")
      .select("branch_id, checklist_id, shift_anchor_date, shift_code")
      .eq("org_id", guard.orgId)
      .eq("shift_anchor_date", today),
    admin.from("branches").select("id, name, slug").eq("org_id", guard.orgId),
  ]);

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

/** A month's submissions; works before migration 0058 (no ai_flagged column) too. */
async function loadSubmissions(orgId: string, start: string, end: string) {
  const admin = createAdminClient();
  const cols =
    "id, branch_id, checklist_id, shift_anchor_date, shift_code, submitted_by_name, ticked_item_ids, not_needed_item_ids, total_items, photo_path, item_photos, note, on_time, submitted_at";
  const q = (c: string) =>
    admin
      .from("shift_checklist_submissions")
      .select(c)
      .eq("org_id", orgId)
      .gte("shift_anchor_date", start)
      .lt("shift_anchor_date", end)
      .order("submitted_at", { ascending: false });
  const withAi = await q(`${cols}, ai_flagged`);
  const res = withAi.error ? await q(cols) : withAi;
  return { data: (res.data ?? []) as any[], error: res.error };
}

export type ResetResult = { ok: true; removed: number } | { ok: false; error: string };

/** All photo paths of a submission: one per task, or the single photo of older submissions. */
function photoPathsOf(row: { photo_path?: string | null; item_photos?: Record<string, string> | null }): string[] {
  const perTask = Object.values(row.item_photos ?? {}).filter(Boolean);
  return perTask.length > 0 ? perTask : row.photo_path ? [row.photo_path] : [];
}

async function deleteSubmissions(
  orgId: string,
  rows: { id: string; photo_path: string | null; item_photos?: Record<string, string> | null }[]
): Promise<ResetResult> {
  if (rows.length === 0) return { ok: true, removed: 0 };
  const admin = createAdminClient();
  const { error } = await admin
    .from("shift_checklist_submissions")
    .delete()
    .eq("org_id", orgId)
    .in("id", rows.map((r) => r.id));
  if (error) return { ok: false, error: error.message };
  const paths = Array.from(new Set(rows.flatMap((r) => [...photoPathsOf(r), ...(r.photo_path ? [r.photo_path] : [])])));
  if (paths.length > 0) await admin.storage.from("checklist-photos").remove(paths);
  revalidatePath("/checklists");
  revalidatePath("/tasks");
  revalidatePath("/clock");
  return { ok: true, removed: rows.length };
}

/** Short-lived links to one submission's photos, for when a manager opens them. Managers only. */
export async function loadSubmissionPhotos(id: string): Promise<{ ok: true; urls: string[] } | { ok: false; error: string }> {
  const guard = await requireManager("checklists.photos");
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const { data } = await admin
    .from("shift_checklist_submissions")
    .select("photo_path, item_photos")
    .eq("org_id", guard.orgId)
    .eq("id", id)
    .maybeSingle();
  const paths = data ? photoPathsOf(data as any) : [];
  if (!paths.length) return { ok: true, urls: [] };
  const { data: signed } = await admin.storage.from("checklist-photos").createSignedUrls(paths, 60 * 30);
  return { ok: true, urls: (signed ?? []).map((x) => x.signedUrl).filter((u): u is string => !!u) };
}

/** Undo one submission (and delete its photo), so the shift can submit that checklist again. Managers only. */
export async function resetChecklistSubmission(id: string): Promise<ResetResult> {
  const guard = await requireManager("checklists.resetOne");
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const { data } = await admin
    .from("shift_checklist_submissions")
    .select("id, photo_path, item_photos")
    .eq("org_id", guard.orgId)
    .eq("id", id);
  return deleteSubmissions(guard.orgId, (data ?? []) as any);
}

/** For testing: undo every submission from the last 24 hours. Managers only. */
export async function resetRecentChecklistSubmissions(): Promise<ResetResult> {
  const guard = await requireManager("checklists.resetRecent");
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("shift_checklist_submissions")
    .select("id, photo_path, item_photos")
    .eq("org_id", guard.orgId)
    .gte("submitted_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
  if (error) return { ok: false, error: error.message };
  return deleteSubmissions(guard.orgId, (data ?? []) as any);
}

export type ChecklistSetup =
  | {
      checklists: {
        id: string;
        title: string;
        items: {
          id: string;
          section: string;
          title: string;
          standard: string | null;
          shifts: ShiftCode[];
          optional: boolean;
          referenceUrl: string | null;
          /** Branch id -> that shop's own reference photo URL. */
          shopRefs: Record<string, string>;
        }[];
      }[];
      /** Shops a task can have its own reference photo for. */
      shops: { id: string; name: string; aiBlocks: boolean }[];
    }
  | { error: string };

/** Every active task with the shifts it's on, for the "Tasks per shift" editor. Managers only. */
export async function loadChecklistSetup(): Promise<ChecklistSetup> {
  const guard = await requireManager("checklists.setup");
  if (!guard.ok) return { error: guard.error };
  const admin = createAdminClient();
  const itemQuery = (cols: string) =>
    admin.from("shift_checklist_items").select(cols).eq("org_id", guard.orgId).eq("active", true).order("sort_order");
  const [{ data: lists }, withRef, { data: shopRows }, shopRefRes] = await Promise.all([
    admin.from("shift_checklists").select("id, title, sort_order").eq("org_id", guard.orgId).eq("active", true).order("sort_order"),
    itemQuery("id, checklist_id, section, title, standard, shifts, optional, sort_order, reference_photo_path"),
    admin.from("branches").select("*").eq("org_id", guard.orgId).order("name"),
    admin.from("checklist_reference_photos").select("item_id, branch_id, photo_path").eq("org_id", guard.orgId),
  ]);
  // Migration 0060 not run yet: no per-shop photos.
  const shopRefRows = shopRefRes.error ? [] : ((shopRefRes.data ?? []) as { item_id: string; branch_id: string; photo_path: string }[]);
  const { data: items } = withRef.error
    ? await itemQuery("id, checklist_id, section, title, standard, shifts, optional, sort_order")
    : withRef;
  const refPaths = [
    ...(items ?? []).map((i: any) => i.reference_photo_path as string | null).filter((p): p is string => !!p),
    ...shopRefRows.map((r) => r.photo_path),
  ];
  const { data: refSigned } = refPaths.length
    ? await admin.storage.from("checklist-photos").createSignedUrls(refPaths, 60 * 60)
    : { data: [] as { path: string | null; signedUrl: string }[] };
  const refUrl = new Map((refSigned ?? []).map((r) => [r.path as string, r.signedUrl]));
  return {
    checklists: (lists ?? []).map((l: any) => ({
      id: l.id as string,
      title: l.title as string,
      items: (items ?? [])
        .filter((i: any) => i.checklist_id === l.id)
        .map((i: any) => ({
          id: i.id as string,
          section: i.section as string,
          title: i.title as string,
          standard: (i.standard as string | null) ?? null,
          shifts: SHIFT_CODES.filter((c) => ((i.shifts as string[]) ?? SHIFT_CODES).includes(c)),
          optional: !!i.optional,
          referenceUrl: i.reference_photo_path ? refUrl.get(i.reference_photo_path) ?? null : null,
          shopRefs: Object.fromEntries(
            shopRefRows
              .filter((r) => r.item_id === i.id && refUrl.has(r.photo_path))
              .map((r) => [r.branch_id, refUrl.get(r.photo_path) as string])
          ),
        })),
    })),
    shops: shopRefRes.error
      ? []
      : (shopRows ?? []).map((b: any) => ({ id: b.id as string, name: b.name as string, aiBlocks: b.checklist_ai_blocks !== false })),
  };
}

/**
 * Change which shifts a task is on, and whether staff may mark it "Not
 * needed this shift". Takes effect from the next time staff open the list;
 * checklists already submitted keep what they had. Managers only.
 */
export async function updateChecklistItem(
  itemId: string,
  patch: { shifts?: ShiftCode[]; optional?: boolean; title?: string; standard?: string | null; section?: string }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const guard = await requireManager("checklists.updateItem");
  if (!guard.ok) return { ok: false, error: guard.error };
  const update: { shifts?: ShiftCode[]; optional?: boolean; title?: string; standard?: string | null; section?: string } = {};
  if (typeof patch.title === "string") {
    const title = patch.title.trim().slice(0, 120);
    if (!title) return { ok: false, error: "A task needs a name." };
    update.title = title;
  }
  if (typeof patch.section === "string") {
    const section = patch.section.trim().slice(0, 80);
    if (!section) return { ok: false, error: "A task needs a group." };
    update.section = section;
  }
  if (patch.standard !== undefined) update.standard = (patch.standard ?? "").trim().slice(0, 500) || null;
  if (patch.shifts) {
    const shifts = SHIFT_CODES.filter((c) => patch.shifts!.includes(c));
    if (shifts.length === 0) return { ok: false, error: "A task needs at least one shift." };
    update.shifts = shifts;
  }
  if (typeof patch.optional === "boolean") update.optional = patch.optional;
  if (Object.keys(update).length === 0) return { ok: true };

  const admin = createAdminClient();
  const { error } = await admin
    .from("shift_checklist_items")
    .update(update)
    .eq("id", itemId)
    .eq("org_id", guard.orgId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/checklists");
  revalidatePath("/tasks");
  revalidatePath("/clock");
  return { ok: true };
}

/**
 * A one-time upload link for a task's reference photo (the angle and view
 * managers want staff photos to match). Managers only.
 */
export async function prepareReferencePhoto(
  itemId: string,
  test = false,
  branchId: string | null = null
): Promise<{ ok: true; path: string; token: string } | { ok: false; error: string }> {
  const guard = await requireManager("checklists.prepareReferencePhoto");
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const { data: item } = await admin.from("shift_checklist_items").select("id").eq("id", itemId).eq("org_id", guard.orgId).maybeSingle();
  if (!item) return { ok: false, error: "That task no longer exists." };
  const path = `${guard.orgId}/${test ? "reference-test" : "reference"}/${itemId}-${branchId ? branchId + "-" : ""}${crypto.randomUUID()}.jpg`;
  const { data, error } = await admin.storage.from("checklist-photos").createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: error?.message ?? "Couldn't prepare the upload." };
  return { ok: true, path: data.path, token: data.token };
}

/**
 * Save (or remove, with null) a task's reference photo: for one shop when
 * branchId is given, else the old all-shops photo. Managers only.
 */
export async function setReferencePhoto(
  itemId: string,
  path: string | null,
  branchId: string | null = null
): Promise<{ ok: true } | { ok: false; error: string }> {
  const guard = await requireManager("checklists.setReferencePhoto");
  if (!guard.ok) return { ok: false, error: guard.error };
  if (path && !path.startsWith(`${guard.orgId}/reference/${itemId}-${branchId ? branchId + "-" : ""}`)) {
    return { ok: false, error: "That photo isn't for this task." };
  }
  const admin = createAdminClient();
  if (branchId) {
    const { data: item } = await admin.from("shift_checklist_items").select("id").eq("id", itemId).eq("org_id", guard.orgId).maybeSingle();
    if (!item) return { ok: false, error: "That task no longer exists." };
    const { data: old, error: readErr } = await admin
      .from("checklist_reference_photos")
      .select("photo_path")
      .eq("org_id", guard.orgId)
      .eq("item_id", itemId)
      .eq("branch_id", branchId)
      .maybeSingle();
    if (readErr) return { ok: false, error: "Run migration 0060_reference_photo_per_shop.sql in Supabase first, then try again." };
    const { error } = path
      ? await admin
          .from("checklist_reference_photos")
          .upsert({ org_id: guard.orgId, item_id: itemId, branch_id: branchId, photo_path: path }, { onConflict: "item_id,branch_id" })
      : await admin.from("checklist_reference_photos").delete().eq("org_id", guard.orgId).eq("item_id", itemId).eq("branch_id", branchId);
    if (error) return { ok: false, error: error.message };
    const oldPath = (old?.photo_path as string | undefined) ?? null;
    if (oldPath && oldPath !== path) await admin.storage.from("checklist-photos").remove([oldPath]);
    revalidatePath("/checklists");
    return { ok: true };
  }
  const { data: item, error: readErr } = await admin
    .from("shift_checklist_items")
    .select("reference_photo_path")
    .eq("id", itemId)
    .eq("org_id", guard.orgId)
    .maybeSingle();
  if (readErr) {
    return { ok: false, error: "Run migration 0058_checklist_photo_ai.sql in Supabase first, then try again." };
  }
  if (!item) return { ok: false, error: "That task no longer exists." };
  const { error } = await admin.from("shift_checklist_items").update({ reference_photo_path: path }).eq("id", itemId).eq("org_id", guard.orgId);
  if (error) return { ok: false, error: error.message };
  const old = (item as any).reference_photo_path as string | null;
  if (old && old !== path) await admin.storage.from("checklist-photos").remove([old]);
  revalidatePath("/checklists");
  return { ok: true };
}

/**
 * Try the AI check on a photo without saving anything: how a manager sees
 * what the AI would say about a staff photo for this task (and tunes the
 * reference photo). The test photo is deleted afterwards. Managers only.
 */
export async function testTaskPhoto(
  itemId: string,
  path: string,
  branchId: string | null = null
): Promise<{ ok: true; verdict: "match" | "mismatch" | "unchecked"; reason: string } | { ok: false; error: string }> {
  const guard = await requireManager("checklists.testTaskPhoto");
  if (!guard.ok) return { ok: false, error: guard.error };
  if (!path.startsWith(`${guard.orgId}/reference-test/${itemId}-`)) return { ok: false, error: "That photo isn't for this task." };
  const admin = createAdminClient();
  try {
    const { data: item } = await admin
      .from("shift_checklist_items")
      .select("title, section, standard, reference_photo_path")
      .eq("id", itemId)
      .eq("org_id", guard.orgId)
      .maybeSingle();
    if (!item) return { ok: false, error: "That task no longer exists." };
    const [refPath, { data: shop }] = await Promise.all([
      referencePathFor(admin, guard.orgId, itemId, branchId, (item as any).reference_photo_path),
      branchId ? admin.from("branches").select("name").eq("id", branchId).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const [{ data: blob }, ref] = await Promise.all([
      admin.storage.from("checklist-photos").download(path),
      refPath ? admin.storage.from("checklist-photos").download(refPath) : Promise.resolve({ data: null }),
    ]);
    const photo = await toImage(blob);
    if (!photo) return { ok: false, error: "Couldn't read that photo." };
    const v = await checkTaskPhoto({
      task: (item as any).title,
      section: (item as any).section,
      standard: (item as any).standard,
      photo,
      reference: await toImage(ref.data ?? null),
      shop: ((shop as any)?.name as string | undefined) ?? null,
    });
    return { ok: true, verdict: v.verdict, reason: v.reason };
  } finally {
    await admin.storage.from("checklist-photos").remove([path]);
  }
}

/**
 * Add a task to a checklist, at the end of its group. Starts on every shift;
 * change the shifts afterwards. Managers only.
 */
export async function addChecklistItem(input: {
  checklistId: string;
  section: string;
  title: string;
  standard?: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const guard = await requireManager("checklists.addItem");
  if (!guard.ok) return { ok: false, error: guard.error };
  const title = String(input.title || "").trim().slice(0, 120);
  const section = String(input.section || "").trim().slice(0, 80);
  if (!title) return { ok: false, error: "Give the task a name." };
  if (!section) return { ok: false, error: "Choose or type a group for the task." };
  const admin = createAdminClient();
  const { data: list } = await admin
    .from("shift_checklists")
    .select("id")
    .eq("id", input.checklistId)
    .eq("org_id", guard.orgId)
    .maybeSingle();
  if (!list) return { ok: false, error: "That checklist no longer exists." };
  const { data: last } = await admin
    .from("shift_checklist_items")
    .select("sort_order")
    .eq("checklist_id", input.checklistId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { error } = await admin.from("shift_checklist_items").insert({
    org_id: guard.orgId,
    checklist_id: input.checklistId,
    section,
    title,
    standard: String(input.standard || "").trim().slice(0, 500) || null,
    sort_order: ((last as any)?.sort_order ?? 0) + 1,
    shifts: SHIFT_CODES,
    optional: false,
    active: true,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/checklists");
  revalidatePath("/tasks");
  revalidatePath("/clock");
  return { ok: true };
}

/**
 * Remove a task. It's hidden, not deleted, so checklists already submitted
 * and the KPI history keep it. Managers only.
 */
export async function removeChecklistItem(itemId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const guard = await requireManager("checklists.removeItem");
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const { error } = await admin
    .from("shift_checklist_items")
    .update({ active: false })
    .eq("id", itemId)
    .eq("org_id", guard.orgId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/checklists");
  revalidatePath("/tasks");
  revalidatePath("/clock");
  return { ok: true };
}

/**
 * AI photo check mode for a shop: reject wrong photos (true), or accept
 * every photo and flag doubtful ones for a manager (false). Managers only.
 */
export async function setShopAiMode(branchId: string, blocks: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  const guard = await requireManager("checklists.setShopAiMode");
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const { error } = await admin
    .from("branches")
    .update({ checklist_ai_blocks: blocks })
    .eq("id", branchId)
    .eq("org_id", guard.orgId);
  if (error) return { ok: false, error: "Run migration 0061_shop_ai_photo_mode.sql in Supabase first, then try again." };
  revalidatePath("/checklists");
  return { ok: true };
}
