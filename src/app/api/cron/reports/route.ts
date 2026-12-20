import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { notify } from "@/lib/notify";
import { bangkokToday } from "@/lib/types";
import {
  buildPeriodReport,
  latestPeriods,
  periodFor,
  reportHeadline,
  REPORT_KIND_LABEL,
  type Period,
} from "@/lib/period-report";

/**
 * Push the daily, weekly and monthly reports to owners and managers.
 *
 * Called by Vercel cron (vercel.json), with .github/workflows/shift-reminders.yml
 * as a backup. Sends
 * only from 08:00 to 10:59 Bangkok (overnight Silom sync and the staff
 * end-of-day log are in by then; the window survives a late scheduler):
 *   every day   yesterday's daily report
 *   Mondays     last week's report
 *   the 1st     last month's report
 * Each carries a dedupe key per person, so it goes out once however often
 * this runs.
 *
 * ?preview=daily|weekly|monthly returns that report as JSON without sending.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SEND_FROM_HOUR = 8;
const SEND_UNTIL_HOUR = 11;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ ok: false, error: "CRON_SECRET is not set." }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const now = new Date();
  const today = bangkokToday(now);
  const latest = latestPeriods(today);
  const { data: orgs } = await admin.from("organizations").select("id");

  const preview = req.nextUrl.searchParams.get("preview");
  if (preview === "daily" || preview === "weekly" || preview === "monthly") {
    const period = periodFor(preview, latest[preview])!;
    const reports = await Promise.all((orgs ?? []).map((o) => buildPeriodReport(o.id as string, period)));
    return NextResponse.json({ ok: true, preview: true, reports: reports.map((r) => ({ headline: reportHeadline(r), ...r })) });
  }

  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", hourCycle: "h23" }).format(now)
  );
  if (hour < SEND_FROM_HOUR || hour >= SEND_UNTIL_HOUR) {
    return NextResponse.json({ ok: true, checkedAt: now.toISOString(), sent: 0, note: "outside the 08:00–11:00 send window" });
  }

  const due: Period[] = [periodFor("daily", latest.daily)!];
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  if (weekday === 1) due.push(periodFor("weekly", latest.weekly)!);
  if (today.endsWith("-01")) due.push(periodFor("monthly", latest.monthly)!);

  const { data: people } = await admin.from("app_users").select("id, org_id").in("role", ["owner", "manager"]);

  let sent = 0;
  for (const org of orgs ?? []) {
    const recipients = (people ?? []).filter((p) => p.org_id === org.id);
    if (recipients.length === 0) continue;
    for (const period of due) {
      // Skip the work if everyone has this one already.
      const dedupeKey = `report:${period.kind}:${period.key}`;
      const { count } = await admin
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("dedupe_key", dedupeKey)
        .in("recipient_app_user_id", recipients.map((r) => r.id as string));
      if ((count ?? 0) >= recipients.length) continue;

      const report = await buildPeriodReport(org.id as string, period);
      const body = reportHeadline(report);
      await Promise.all(
        recipients.map((r) =>
          notify({
            orgId: org.id as string,
            recipientAppUserId: r.id as string,
            kind: "announcement",
            title: `${REPORT_KIND_LABEL[period.kind]} · ${period.label}`,
            body,
            link: `/reports/${period.kind}/${period.key}`,
            dedupeKey,
          })
        )
      );
      sent += recipients.length;
    }
  }

  return NextResponse.json({ ok: true, checkedAt: now.toISOString(), sent, due: due.map((p) => `${p.kind}:${p.key}`) });
}
