import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Received-item and low-stock photos are shared to the LINE report group,
 * so the app keeps only a short-lived copy:
 *   - Received: the photo goes after RECEIVED_PHOTO_DAYS; the log line stays
 *     (storage_path set to null, shown as "Photo in LINE").
 *   - Low stock: the whole entry goes after LOW_STOCK_DAYS ("reset").
 * Used by the daily cron and by the manager's "Clean up now" button.
 */
export const RECEIVED_PHOTO_DAYS = 2;
export const LOW_STOCK_DAYS = 30;

const BUCKET = "received-items";
const DAY = 24 * 60 * 60 * 1000;
const BATCH = 500;

export type CleanupResult = { photosRemoved: number; lowStockRemoved: number };

export async function cleanupReceivedItems(orgId?: string): Promise<CleanupResult> {
  const admin = createAdminClient();
  const result: CleanupResult = { photosRemoved: 0, lowStockRemoved: 0 };

  // Low stock older than a month: delete photo + entry.
  for (;;) {
    let q = admin
      .from("received_items")
      .select("id, storage_path")
      .eq("type", "low_stock")
      .lt("created_at", new Date(Date.now() - LOW_STOCK_DAYS * DAY).toISOString())
      .limit(BATCH);
    if (orgId) q = q.eq("org_id", orgId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    const paths = data.map((r) => r.storage_path as string | null).filter((p): p is string => !!p);
    if (paths.length > 0) await admin.storage.from(BUCKET).remove(paths);
    const { error: delError } = await admin.from("received_items").delete().in("id", data.map((r) => r.id as string));
    if (delError) throw new Error(delError.message);
    result.lowStockRemoved += data.length;
    if (data.length < BATCH) break;
  }

  // Received photos older than RECEIVED_PHOTO_DAYS: delete the photo, keep the line.
  for (;;) {
    let q = admin
      .from("received_items")
      .select("id, storage_path")
      .eq("type", "received")
      .not("storage_path", "is", null)
      .lt("created_at", new Date(Date.now() - RECEIVED_PHOTO_DAYS * DAY).toISOString())
      .limit(BATCH);
    if (orgId) q = q.eq("org_id", orgId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    await admin.storage.from(BUCKET).remove(data.map((r) => r.storage_path as string));
    const { error: upError } = await admin
      .from("received_items")
      .update({ storage_path: null })
      .in("id", data.map((r) => r.id as string));
    if (upError) throw new Error(upError.message);
    result.photosRemoved += data.length;
    if (data.length < BATCH) break;
  }

  return result;
}
