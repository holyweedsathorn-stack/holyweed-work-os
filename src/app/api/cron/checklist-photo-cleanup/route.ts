import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Daily: delete shift checklist photos older than KEEP_DAYS from storage.
 * Staff post each photo to the LINE report group when they submit, so the
 * app only keeps a short-lived copy for the Shift checklists page. The
 * submission row (who, when, tasks ticked, on time) is kept, so the KPI is
 * unaffected; the page just shows no thumbnail for older ones.
 *
 * Looks back only SCAN_DAYS so each run re-checks a bounded set (removing a
 * file that's already gone is a no-op).
 */
const KEEP_DAYS = 7;
const SCAN_DAYS = 45;
const BUCKET = "checklist-photos";

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const day = 24 * 60 * 60 * 1000;
  const { data, error } = await admin
    .from("shift_checklist_submissions")
    .select("photo_path, item_photos")
    .lt("submitted_at", new Date(Date.now() - KEEP_DAYS * day).toISOString())
    .gte("submitted_at", new Date(Date.now() - SCAN_DAYS * day).toISOString());
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });

  const paths = Array.from(
    new Set(
      (data ?? []).flatMap((r: any) => [r.photo_path as string, ...Object.values((r.item_photos ?? {}) as Record<string, string>)])
    )
  ).filter(Boolean);
  let removed = 0;
  for (let i = 0; i < paths.length; i += 500) {
    const { data: gone, error: rmError } = await admin.storage.from(BUCKET).remove(paths.slice(i, i + 500));
    if (rmError) return NextResponse.json({ ok: false, error: rmError.message, removed }, { status: 500 });
    removed += gone?.length ?? 0;
  }
  // AI-checked photos (rejected ones were never submitted) and their check
  // rows: same retention. Skipped quietly before migration 0058.
  const { data: checks, error: checkErr } = await admin
    .from("checklist_photo_checks")
    .select("id, photo_path")
    .lt("created_at", new Date(Date.now() - KEEP_DAYS * day).toISOString())
    .limit(1000);
  let checksRemoved = 0;
  if (!checkErr && checks && checks.length > 0) {
    const checkPaths = checks.map((c: any) => c.photo_path as string);
    for (let i = 0; i < checkPaths.length; i += 500) {
      await admin.storage.from(BUCKET).remove(checkPaths.slice(i, i + 500));
    }
    await admin.from("checklist_photo_checks").delete().in("id", checks.map((c: any) => c.id as string));
    checksRemoved = checks.length;
  }

  return NextResponse.json({ ok: true, checked: paths.length, removed, checksRemoved });
}
