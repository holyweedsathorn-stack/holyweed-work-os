"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/guard";
import { cleanupReceivedItems } from "@/lib/received-items-cleanup";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ItemReportType } from "@/app/clock/received-item-actions";

const BUCKET = "received-items";
const SIGNED_URL_TTL = 60 * 10; // 10 minutes — plenty for opening a photo, short if leaked.

export type ReceivedItem = {
  id: string;
  type: ItemReportType;
  employeeName: string;
  branchName: string;
  note: string | null;
  createdAt: string;
  photoUrl: string | null;
  reply: string | null;
  replyByName: string | null;
  replyAt: string | null;
  resolvedAt: string | null;
  resolvedByName: string | null;
};

/**
 * Every logged photo, newest first, with a fresh signed URL each — same
 * pattern as the marketing library. Covers both "received" and "low_stock"
 * types; the page groups these by date and tags each by type.
 */
export async function listReceivedItems(): Promise<ReceivedItem[] | { error: string }> {
  const guard = await requireManager("receivedItems.list");
  if (!guard.ok) return { error: guard.error };

  const admin = createAdminClient();

  const [{ data: rows, error }, { data: branches }] = await Promise.all([
    admin
      .from("received_items")
      .select("id, type, employee_name, branch_id, note, storage_path, created_at, reply, reply_by_name, reply_at, resolved_at, resolved_by_name")
      .eq("org_id", guard.orgId)
      .order("created_at", { ascending: false })
      .limit(300),
    admin.from("branches").select("id, name").eq("org_id", guard.orgId),
  ]);

  if (error || !rows) return { error: error?.message ?? "Could not load received items." };

  const branchById = new Map((branches ?? []).map((b) => [b.id as string, b.name as string]));

  // Photos are deleted after a few days (they live in LINE), so only sign
  // the ones still stored, in one call.
  const paths = rows.map((r) => r.storage_path as string | null).filter((p): p is string => !!p);
  const { data: signedRows } = paths.length
    ? await admin.storage.from(BUCKET).createSignedUrls(paths, SIGNED_URL_TTL)
    : { data: [] as { path: string | null; signedUrl: string | null }[] };
  const urlByPath = new Map((signedRows ?? []).map((x) => [x.path as string, x.signedUrl as string | null]));

  const items = rows.map((row): ReceivedItem => {
      return {
        id: row.id as string,
        type: (row.type as ItemReportType) ?? "received",
        employeeName: row.employee_name as string,
        branchName: branchById.get(row.branch_id as string) ?? "—",
        note: row.note as string | null,
        createdAt: row.created_at as string,
        photoUrl: row.storage_path ? urlByPath.get(row.storage_path as string) ?? null : null,
        reply: row.reply as string | null,
        replyByName: row.reply_by_name as string | null,
        replyAt: row.reply_at as string | null,
        resolvedAt: row.resolved_at as string | null,
        resolvedByName: row.resolved_by_name as string | null,
      };
  });

  return items;
}

/**
 * Run the photo clean-up now instead of waiting for tonight's job: received
 * photos older than 2 days go (the log line stays), low-stock flags older
 * than 1 month are deleted. Managers only.
 */
export async function cleanUpReceivedItemsNow(): Promise<
  { ok: true; photosRemoved: number; lowStockRemoved: number } | { ok: false; error: string }
> {
  const guard = await requireManager("receivedItems.cleanUp");
  if (!guard.ok) return { ok: false, error: guard.error };
  try {
    const res = await cleanupReceivedItems(guard.orgId);
    revalidatePath("/received-items");
    revalidatePath("/clock");
    return { ok: true, ...res };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Clean-up failed." };
  }
}
