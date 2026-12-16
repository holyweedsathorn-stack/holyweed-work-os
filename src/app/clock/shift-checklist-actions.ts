"use server";

import { revalidatePath } from "next/cache";
import { requireEmployee } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays } from "@/lib/types";
import {
  activeShift,
  shiftWindow,
  typeFor,
  type ShiftCode,
  type ShiftType,
} from "@/lib/shifts";
import { ON_TIME_GRACE_MINUTES } from "@/lib/checklist-kpi";

export type Result = { ok: true } | { ok: false; error: string };
/** On success, the report text staff share to the LINE group with the photo. */
export type SubmitResult = { ok: true; shareText: string } | { ok: false; error: string };

const PHOTO_BUCKET = "checklist-photos";
/** A shift that ended this recently can still be submitted (it just won't count as on time). */
const LATE_SUBMIT_WINDOW_MS = 3 * 60 * 60 * 1000;

function bangkokToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
}

type MyShift = { shift_date: string; shift_type: ShiftCode; branch_id: string };

/**
 * The shift a checklist should be filed against: the one running now, or —
 * so a closing person finishing a few minutes after the end isn't locked
 * out — the one that ended within the last few hours.
 */
async function currentShiftFor(employeeId: string) {
  const admin = createAdminClient();
  const today = bangkokToday();
  const [{ data: rows }, { data: typeRows }] = await Promise.all([
    admin
      .from("shifts")
      .select("shift_date, shift_type, branch_id")
      .eq("employee_id", employeeId)
      .gte("shift_date", addDays(today, -2))
      .lte("shift_date", addDays(today, 1)),
    admin.from("shift_types").select("*"),
  ]);
  const shifts = (rows ?? []) as MyShift[];
  const types = (typeRows ?? []) as ShiftType[];

  const live = activeShift(shifts, types);
  if (live) {
    const type = typeFor(types, live.shift_type, live.branch_id)!;
    return { shift: live, endsAt: shiftWindow(live.shift_date, type).endsAt, label: type.label };
  }

  const now = Date.now();
  let best: { s: MyShift; endsAt: Date; label: string } | null = null;
  for (const s of shifts) {
    const type = typeFor(types, s.shift_type, s.branch_id);
    if (!type) continue;
    const { endsAt } = shiftWindow(s.shift_date, type);
    const ago = now - endsAt.getTime();
    if (ago >= 0 && ago <= LATE_SUBMIT_WINDOW_MS && (!best || endsAt > best.endsAt)) {
      best = { s, endsAt, label: type.label };
    }
  }
  return best ? { shift: best.s, endsAt: best.endsAt, label: best.label } : null;
}

export type ShiftChecklistView = {
  id: string;
  title: string;
  sections: {
    name: string;
    items: { id: string; title: string; standard: string | null; optional: boolean }[];
  }[];
  submission: { byName: string; at: string; ticked: number; notNeeded: number; total: number } | null;
};

export type MyShiftChecklists = {
  shift: { anchorDate: string; code: ShiftCode; label: string } | null;
  checklists: ShiftChecklistView[];
};

/** What the clock screen shows: today's shift and the state of each checklist. */
export async function getMyShiftChecklists(): Promise<MyShiftChecklists | { error: string }> {
  const guard = await requireEmployee("clock.shiftChecklists", { silent: true });
  if (!guard.ok) return { error: guard.error };

  const current = await currentShiftFor(guard.employeeId);
  if (!current) return { shift: null, checklists: [] };

  const admin = createAdminClient();
  const { shift } = current;
  const [{ data: lists, error: listsError }, { data: items, error: itemsError }, { data: subs }] = await Promise.all([
    admin
      .from("shift_checklists")
      .select("id, title, sort_order")
      .eq("org_id", guard.orgId)
      .eq("active", true)
      .order("sort_order"),
    admin
      .from("shift_checklist_items")
      .select("id, checklist_id, section, title, standard, optional, sort_order")
      .eq("org_id", guard.orgId)
      .eq("active", true)
      .contains("shifts", [shift.shift_type])
      .order("sort_order"),
    admin
      .from("shift_checklist_submissions")
      .select("checklist_id, submitted_by_name, submitted_at, ticked_item_ids, not_needed_item_ids, total_items")
      .eq("branch_id", shift.branch_id)
      .eq("shift_anchor_date", shift.shift_date)
      .eq("shift_code", shift.shift_type),
  ]);

  // Don't silently show nothing if the query fails (e.g. a missing migration).
  const loadError = listsError ?? itemsError;
  if (loadError) return { error: loadError.message };

  const subBy = new Map((subs ?? []).map((s: any) => [s.checklist_id as string, s]));

  // A checklist with no tasks on this shift (e.g. all its tasks are
  // Morning-only) isn't shown and isn't expected.
  const checklists: ShiftChecklistView[] = (lists ?? []).flatMap((l: any) => {
    const sections: ShiftChecklistView["sections"] = [];
    for (const it of (items ?? []).filter((i: any) => i.checklist_id === l.id)) {
      let sec = sections.find((s) => s.name === it.section);
      if (!sec) sections.push((sec = { name: it.section as string, items: [] }));
      sec.items.push({
        id: it.id as string,
        title: it.title as string,
        standard: (it.standard as string) ?? null,
        optional: !!it.optional,
      });
    }
    const sub: any = subBy.get(l.id);
    if (sections.length === 0 && !sub) return [];
    return [{
      id: l.id as string,
      title: l.title as string,
      sections,
      submission: sub
        ? {
            byName: sub.submitted_by_name as string,
            at: sub.submitted_at as string,
            ticked: (sub.ticked_item_ids as string[]).length,
            notNeeded: ((sub.not_needed_item_ids as string[]) ?? []).length,
            total: sub.total_items as number,
          }
        : null,
    }];
  });

  return {
    shift: { anchorDate: shift.shift_date, code: shift.shift_type, label: current.label },
    checklists,
  };
}

/** Storage folder for one checklist's photos on one shift. */
function photoFolder(orgId: string, shift: MyShift, checklistId: string) {
  return `${orgId}/${shift.branch_id}/${shift.shift_date}-${shift.shift_type}/${checklistId}`;
}

/**
 * A one-time upload link for one task's photo. The phone uploads straight to
 * storage with it (not through our server), so a checklist with nine photos
 * doesn't hit the server's request-size limit.
 */
export async function prepareChecklistPhoto(
  checklistId: string,
  itemId: string
): Promise<{ ok: true; path: string; token: string } | { ok: false; error: string }> {
  const guard = await requireEmployee("clock.prepareChecklistPhoto");
  if (!guard.ok) return { ok: false, error: guard.error };
  const current = await currentShiftFor(guard.employeeId);
  if (!current) return { ok: false, error: "You can only add photos during your rostered shift." };

  const admin = createAdminClient();
  const { data: item } = await admin
    .from("shift_checklist_items")
    .select("id")
    .eq("id", itemId)
    .eq("checklist_id", checklistId)
    .eq("org_id", guard.orgId)
    .eq("active", true)
    .contains("shifts", [current.shift.shift_type])
    .maybeSingle();
  if (!item) return { ok: false, error: "That task no longer exists — reload the page." };

  const path = `${photoFolder(guard.orgId, current.shift, checklistId)}/${itemId}-${crypto.randomUUID()}.jpg`;
  const { data, error } = await admin.storage.from(PHOTO_BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: error?.message ?? "Couldn't prepare the upload." };
  return { ok: true, path: data.path, token: data.token };
}

export type ChecklistSubmission = {
  checklistId: string;
  /** Task ids that were done. */
  ticked: string[];
  /** Task id -> storage path of its photo (from prepareChecklistPhoto). One per ticked task. */
  photos: Record<string, string>;
  /** Task ids marked "Not needed this shift" (only tasks that allow it). */
  notNeeded?: string[];
  /** Task id -> why it wasn't done. One per task neither ticked nor "not needed". */
  reasons: Record<string, string>;
  note: string;
};

/**
 * Submit one checklist for the current shift: the ticked tasks, a photo for
 * EACH ticked task (already uploaded), and a reason for each unticked one.
 */
export async function submitShiftChecklist(input: ChecklistSubmission): Promise<SubmitResult> {
  const guard = await requireEmployee("clock.submitShiftChecklist");
  if (!guard.ok) return { ok: false, error: guard.error };

  const checklistId = String(input.checklistId || "");
  const ticked = Array.from(new Set((input.ticked ?? []).map(String)));
  const tickedSet = new Set(ticked);
  const notNeeded = Array.from(new Set((input.notNeeded ?? []).map(String))).filter((id) => !tickedSet.has(id));
  const generalNote = String(input.note || "").trim().slice(0, 500);

  const current = await currentShiftFor(guard.employeeId);
  if (!current) {
    return { ok: false, error: "You can only submit a checklist during your rostered shift." };
  }
  const { shift } = current;

  const admin = createAdminClient();
  const { data: list } = await admin
    .from("shift_checklists")
    .select("id")
    .eq("id", checklistId)
    .eq("org_id", guard.orgId)
    .eq("active", true)
    .maybeSingle();
  if (!list) return { ok: false, error: "That checklist no longer exists." };

  const { data: items } = await admin
    .from("shift_checklist_items")
    .select("id, title, optional")
    .eq("checklist_id", checklistId)
    .eq("active", true)
    .contains("shifts", [shift.shift_type])
    .order("sort_order");
  const validIds = new Set((items ?? []).map((i: any) => i.id as string));
  const optionalIds = new Set((items ?? []).filter((i: any) => i.optional).map((i: any) => i.id as string));
  if (validIds.size === 0) return { ok: false, error: "That checklist has no tasks on this shift." };
  if (ticked.some((id) => !validIds.has(id)) || notNeeded.some((id) => !optionalIds.has(id))) {
    return { ok: false, error: "The checklist changed — reload the page and try again." };
  }
  const notNeededSet = new Set(notNeeded);
  if (ticked.length === 0 && notNeeded.length < validIds.size) {
    return { ok: false, error: "Tick the tasks you finished first." };
  }

  // Every ticked task needs its own photo, uploaded into this shift's folder
  // for this checklist (so a path can't point at someone else's photo).
  const folder = photoFolder(guard.orgId, shift, checklistId);
  const photos: Record<string, string> = {};
  for (const id of ticked) {
    const path = String(input.photos?.[id] || "");
    if (!path || !path.startsWith(`${folder}/${id}-`)) {
      const missingCount = ticked.filter((t) => !input.photos?.[t]).length;
      return {
        ok: false,
        error: `Add a photo for each ticked task (${missingCount || 1} missing).`,
      };
    }
    photos[id] = path;
  }
  const { data: stored } = await admin.storage.from(PHOTO_BUCKET).list(folder, { limit: 1000 });
  const storedNames = new Set((stored ?? []).map((f) => `${folder}/${f.name}`));
  if (Object.values(photos).some((p) => !storedNames.has(p))) {
    return { ok: false, error: "A photo didn't finish uploading — take it again and resubmit." };
  }

  // Unticked tasks are allowed, but each needs its own reason, so a
  // half-done list can't be waved through silently. The reasons are stored
  // in the submission's note, one line per task, above any general note.
  const unticked = (items ?? []).filter(
    (i: any) => !tickedSet.has(i.id) && !notNeededSet.has(i.id)
  ) as { id: string; title: string }[];
  const reasonOf = (id: string) => String(input.reasons?.[id] || "").trim().slice(0, 200);
  const missing = unticked.filter((i) => !reasonOf(i.id));
  if (missing.length > 0) {
    return {
      ok: false,
      error: `Write why each unticked task wasn't done (${missing.length} still empty).`,
    };
  }
  const reasonLines = unticked.map((i) => `• ${i.title}: ${reasonOf(i.id)}`);
  const note =
    [...reasonLines, generalNote ? (reasonLines.length > 0 ? `Note: ${generalNote}` : generalNote) : ""]
      .filter(Boolean)
      .join("\n") || null;

  // photo_path keeps the first task's photo (older screens read it);
  // item_photos has one per ticked task.
  const ordered = (items ?? []).map((i: any) => i.id as string).filter((id) => photos[id]);
  const onTime = Date.now() <= current.endsAt.getTime() + ON_TIME_GRACE_MINUTES * 60000;
  const { error } = await admin.from("shift_checklist_submissions").insert({
    org_id: guard.orgId,
    branch_id: shift.branch_id,
    checklist_id: checklistId,
    shift_anchor_date: shift.shift_date,
    shift_code: shift.shift_type,
    submitted_by: guard.employeeId,
    submitted_by_name: guard.fullName,
    ticked_item_ids: ticked,
    not_needed_item_ids: notNeeded,
    total_items: validIds.size,
    photo_path: ordered.length > 0 ? photos[ordered[0]] : null,
    item_photos: photos,
    note,
    on_time: onTime,
  });

  if (error) {
    if (error.code === "23505") {
      await admin.storage.from(PHOTO_BUCKET).remove(Object.values(photos));
      return { ok: false, error: "Someone on your shift already submitted this checklist." };
    }
    return { ok: false, error: error.message };
  }

  const shareText = await buildShareText({
    orgId: guard.orgId,
    checklistId,
    branchId: shift.branch_id,
    shiftDate: shift.shift_date,
    shiftCode: shift.shift_type,
    shiftLabel: current.label,
    submittedBy: guard.fullName,
    tickedIds: tickedSet,
    notNeededIds: notNeededSet,
    totalItems: validIds.size,
    onTime,
    note,
  });

  revalidatePath("/clock");
  revalidatePath("/checklists");
  return { ok: true, shareText };
}

/**
 * Share an already-submitted checklist for the current shift to LINE (for
 * when it wasn't shared at submit time): the report text and a short-lived
 * link to its photo, if the app still has it.
 */
export async function getChecklistShare(
  checklistId: string
): Promise<
  { ok: true; shareText: string; photos: { url: string; label: string }[] } | { ok: false; error: string }
> {
  const guard = await requireEmployee("clock.getChecklistShare");
  if (!guard.ok) return { ok: false, error: guard.error };
  const current = await currentShiftFor(guard.employeeId);
  if (!current) return { ok: false, error: "You're not on a shift right now." };
  const { shift } = current;

  const admin = createAdminClient();
  const { data: sub } = await admin
    .from("shift_checklist_submissions")
    .select("submitted_by_name, ticked_item_ids, not_needed_item_ids, total_items, on_time, note, photo_path, item_photos")
    .eq("org_id", guard.orgId)
    .eq("branch_id", shift.branch_id)
    .eq("checklist_id", checklistId)
    .eq("shift_anchor_date", shift.shift_date)
    .eq("shift_code", shift.shift_type)
    .maybeSingle();
  if (!sub) return { ok: false, error: "That checklist hasn't been submitted for this shift." };

  const photoList = submissionPhotos(sub);
  const itemIds = photoList.map((p) => p.itemId).filter((id): id is string => !!id);
  const [shareText, { data: signed }, { data: titled }] = await Promise.all([
    buildShareText({
      orgId: guard.orgId,
      checklistId,
      branchId: shift.branch_id,
      shiftDate: shift.shift_date,
      shiftCode: shift.shift_type,
      shiftLabel: current.label,
      submittedBy: sub.submitted_by_name as string,
      tickedIds: new Set(sub.ticked_item_ids as string[]),
      notNeededIds: new Set((sub.not_needed_item_ids as string[]) ?? []),
      totalItems: sub.total_items as number,
      onTime: sub.on_time as boolean,
      note: (sub.note as string) ?? null,
    }),
    admin.storage.from(PHOTO_BUCKET).createSignedUrls(
      photoList.map((p) => p.path),
      10 * 60
    ),
    itemIds.length > 0
      ? admin.from("shift_checklist_items").select("id, title, sort_order").in("id", itemIds)
      : Promise.resolve({ data: [] as { id: string; title: string; sort_order: number }[] }),
  ]);
  const titleOf = new Map((titled ?? []).map((t: any) => [t.id as string, t.title as string]));
  const orderOf = new Map((titled ?? []).map((t: any) => [t.id as string, (t.sort_order as number) ?? 0]));
  const photos = photoList
    .map((p, i) => ({
      url: signed?.[i]?.signedUrl ?? "",
      label: p.itemId ? titleOf.get(p.itemId) ?? "" : "",
      order: p.itemId ? orderOf.get(p.itemId) ?? 0 : 0,
    }))
    .filter((p) => !!p.url)
    .sort((a, b) => a.order - b.order)
    .map(({ url, label }) => ({ url, label }));
  return { ok: true, shareText, photos };
}

/** All photos of a submission: one per task, or the single photo of older submissions. */
function submissionPhotos(sub: {
  photo_path?: string | null;
  item_photos?: Record<string, string> | null;
}): { itemId: string | null; path: string }[] {
  const perTask = Object.entries(sub.item_photos ?? {})
    .filter(([, path]) => !!path)
    .map(([itemId, path]) => ({ itemId, path }));
  return perTask.length > 0 ? perTask : sub.photo_path ? [{ itemId: null, path: sub.photo_path }] : [];
}

/**
 * The report staff post to the LINE group with the photo, from their own
 * LINE: checklist, branch, shift, everyone rostered on it, tasks not done.
 */
async function buildShareText(p: {
  orgId: string;
  checklistId: string;
  branchId: string;
  shiftDate: string;
  shiftCode: ShiftCode;
  shiftLabel: string;
  submittedBy: string;
  tickedIds: Set<string>;
  notNeededIds: Set<string>;
  totalItems: number;
  onTime: boolean;
  note: string | null;
}): Promise<string> {
  const admin = createAdminClient();
  const [{ data: list }, { data: items }, { data: branch }, { data: rostered }] = await Promise.all([
    admin.from("shift_checklists").select("title").eq("id", p.checklistId).maybeSingle(),
    admin
      .from("shift_checklist_items")
      .select("id, title")
      .eq("checklist_id", p.checklistId)
      .eq("active", true)
      .contains("shifts", [p.shiftCode])
      .order("sort_order"),
    admin.from("branches").select("name").eq("id", p.branchId).maybeSingle(),
    admin
      .from("shifts")
      .select("employee:employees(full_name)")
      .eq("org_id", p.orgId)
      .eq("branch_id", p.branchId)
      .eq("shift_date", p.shiftDate)
      .eq("shift_type", p.shiftCode),
  ]);

  const names = Array.from(
    new Set((rostered ?? []).map((r: any) => (r.employee?.full_name as string) ?? "").filter(Boolean))
  );
  const notDone = (items ?? [])
    .filter((i: any) => !p.tickedIds.has(i.id) && !p.notNeededIds.has(i.id))
    .map((i: any) => i.title as string);
  const allNotNeeded = p.tickedIds.size === 0 && p.notNeededIds.size > 0 && notDone.length === 0;
  const date = new Date(`${p.shiftDate}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

  const lines = [
    `${allNotNeeded ? "➖" : notDone.length === 0 ? "✅" : "⚠️"} ${list?.title ?? "Shift checklist"}`,
    `${branch?.name ?? ""} · ${p.shiftLabel} · ${date}`,
    `On shift: ${names.length > 0 ? names.join(", ") : "—"}`,
    `Submitted by ${p.submittedBy} · ${p.onTime ? "on time" : "LATE"}`,
    allNotNeeded
      ? "Nothing needed this shift (no guests)"
      : `Tasks: ${p.tickedIds.size}/${p.totalItems}${p.notNeededIds.size > 0 ? ` · ${p.notNeededIds.size} not needed` : ""}`,
  ];
  if (notDone.length > 0) {
    // When tasks are unticked the note holds one "• task: reason" line each
    // (plus any general note), so print it under "Not done".
    lines.push("Not done:");
    lines.push(p.note ?? notDone.map((t) => `• ${t}`).join("\n"));
  } else if (p.note) {
    lines.push(`Note: ${p.note}`);
  }

  return lines.join("\n");
}
