import { NextRequest, NextResponse } from "next/server";
import { cleanupReceivedItems } from "@/lib/received-items-cleanup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Daily: drop old received-item photos and month-old low-stock flags (see lib/received-items-cleanup). */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await cleanupReceivedItems()) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
