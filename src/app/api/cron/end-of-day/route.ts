import { NextRequest, NextResponse } from "next/server";
import { cleanupPosSnapshots, remindShopSales } from "@/lib/end-of-day-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 23:00 Bangkok: remind closing staff about end-of-day sales, and clear out
 * old live-sales snapshots. Each job runs even if the other fails.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const [reminder, cleanup] = await Promise.allSettled([remindShopSales(), cleanupPosSnapshots()]);
  const show = (r: PromiseSettledResult<unknown>) =>
    r.status === "fulfilled" ? r.value : { error: r.reason instanceof Error ? r.reason.message : "failed" };
  const ok = reminder.status === "fulfilled" && cleanup.status === "fulfilled";
  return NextResponse.json({ ok, reminder: show(reminder), cleanup: show(cleanup) }, { status: ok ? 200 : 500 });
}
