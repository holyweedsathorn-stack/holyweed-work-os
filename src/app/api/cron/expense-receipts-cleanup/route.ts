import { NextRequest, NextResponse } from "next/server";
import { cleanupExpenseReceipts } from "@/lib/expense-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Daily: delete expense receipt photos older than 2 months (they're in LINE). The expense rows stay. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await cleanupExpenseReceipts()) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
