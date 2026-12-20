import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { notify } from "@/lib/notify";
import { addDays, bangkokToday, fmtTimeBKK } from "@/lib/types";
import {
  closestRosteredShift,
  hhmm,
  shiftWindow,
  typeFor,
  type ShiftCode,
  type ShiftType,
} from "@/lib/shifts";

/**
 * Clock-in / clock-out reminders, pushed to staff phones.
 *
 * Called every 5 minutes by Vercel cron (vercel.json), with
 * .github/workflows/shift-reminders.yml as a backup. Each reminder carries a dedupe key, so
 * however often this runs, a person gets each reminder at most once:
 *
 *   shift:<shift id>:start   "your shift starts soon, remember to clock in"
 *   clockout:<entry id>      "your shift ended, you're still clocked in"
 *   shopsales:<branch>:<date> "log yesterday's sales", to whoever is still
 *                            clocked in at that shop after midnight
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Send the clock-in reminder this many minutes before the rostered start. */
const REMIND_BEFORE_START_MINUTES = 10;

/**
 * GitHub's scheduler can run late, so a start reminder that was due still
 * goes out up to this many minutes after the shift began (if they haven't
 * clocked in by then). After that it is skipped rather than sent stale.
 */
const START_REMINDER_LATEST_MINUTES = 30;

/** Remind someone still clocked in this many minutes after their shift ends. */
const REMIND_AFTER_END_MINUTES = 15;

/**
 * Window (Bangkok minutes after midnight) for the "log yesterday's sales"
 * reminder: 00:15 until 05:00. It goes to whoever is clocked in at the shop.
 */
const SALES_REMINDER_FROM_MINUTES = 15;
const SALES_REMINDER_UNTIL_MINUTES = 5 * 60;

type RosterRow = {
  id: string;
  org_id: string;
  employee_id: string;
  branch_id: string;
  shift_date: string;
  shift_type: ShiftCode;
};

type EntryRow = {
  id: string;
  employee_id: string;
  branch_id: string;
  clock_in: string;
  clock_out: string | null;
};

type AppUserRow = { id: string; org_id: string; employee_id: string };

export async function GET(req: NextRequest) {
  // Unlike silom-sync, refuse outright when no secret is configured: this
  // route pushes notifications to people's phones, so it must never be an
  // open URL.
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ ok: false, error: "CRON_SECRET is not set." }, { status: 500 });
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const now = new Date();
  const t = now.getTime();
  const today = bangkokToday(now);
  const twoDaysAgo = new Date(t - 2 * 86400000).toISOString();

  const [shiftsRes, typesRes, usersRes, entriesRes] = await Promise.all([
    admin
      .from("shifts")
      .select("id, org_id, employee_id, branch_id, shift_date, shift_type")
      .gte("shift_date", addDays(today, -2))
      .lte("shift_date", addDays(today, 1))
      .returns<RosterRow[]>(),
    admin
      .from("shift_types")
      .select("id, branch_id, code, label, start_time, duration_minutes, sort_order, active")
      .returns<ShiftType[]>(),
    admin
      .from("app_users")
      .select("id, org_id, employee_id")
      .not("employee_id", "is", null)
      .returns<AppUserRow[]>(),
    // Everything still open, plus anything clocked in recently — enough to
    // tell whether someone has already clocked in for a shift starting now.
    admin
      .from("time_entries")
      .select("id, employee_id, branch_id, clock_in, clock_out")
      .or(`clock_out.is.null,clock_in.gte.${twoDaysAgo}`)
      .returns<EntryRow[]>(),
  ]);

  const failed = [shiftsRes, typesRes, usersRes, entriesRes].find((r) => r.error);
  if (failed?.error) {
    return NextResponse.json({ ok: false, error: failed.error.message }, { status: 500 });
  }

  const shifts = shiftsRes.data ?? [];
  const types = typesRes.data ?? [];
  const entries = entriesRes.data ?? [];
  const userByEmployee = new Map((usersRes.data ?? []).map((u) => [u.employee_id, u]));

  const sends: Promise<void>[] = [];
  let startReminders = 0;
  let clockOutReminders = 0;

  // 1. Clock-in reminders: a rostered shift starting within the next
  //    REMIND_BEFORE_START_MINUTES (or that started a little while ago, if
  //    this run is late), for someone who hasn't clocked in for it yet.
  for (const s of shifts) {
    const type = typeFor(types, s.shift_type, s.branch_id);
    if (!type) continue;
    const { startsAt } = shiftWindow(s.shift_date, type);
    const minutesToStart = (startsAt.getTime() - t) / 60000;
    if (minutesToStart > REMIND_BEFORE_START_MINUTES) continue;
    if (minutesToStart < -START_REMINDER_LATEST_MINUTES) continue;

    const user = userByEmployee.get(s.employee_id);
    if (!user) continue;

    // Already clocked in for it (or still clocked in from before, which the
    // clock-out reminder below deals with).
    const windowStart = startsAt.getTime() - 4 * 3600000;
    const alreadyIn = entries.some(
      (e) =>
        e.employee_id === s.employee_id &&
        (!e.clock_out || new Date(e.clock_in).getTime() >= windowStart)
    );
    if (alreadyIn) continue;

    const start = hhmm(type.start_time);
    startReminders += 1;
    sends.push(
      notify({
        orgId: s.org_id,
        recipientAppUserId: user.id,
        kind: "shift_reminder",
        title: `${type.label} shift at ${start}`,
        body:
          minutesToStart > 0
            ? `Your ${type.label} shift starts at ${start}. Remember to clock in when you arrive.`
            : `Your ${type.label} shift started at ${start} and you haven't clocked in yet.`,
        link: "/clock",
        dedupeKey: `shift:${s.id}:start`,
      })
    );
  }

  // 2. Clock-out reminders: still clocked in REMIND_AFTER_END_MINUTES after
  //    the end of the rostered shift the clock-in belongs to.
  for (const e of entries) {
    if (e.clock_out) continue;
    const match = closestRosteredShift(new Date(e.clock_in), e.employee_id, shifts, types);
    if (!match) continue; // no roster, so no known end time
    if (t < match.endsAt.getTime() + REMIND_AFTER_END_MINUTES * 60000) continue;

    const user = userByEmployee.get(e.employee_id);
    if (!user) continue;

    clockOutReminders += 1;
    sends.push(
      notify({
        orgId: match.shift.org_id,
        recipientAppUserId: user.id,
        kind: "clock_out_reminder",
        title: "You're still clocked in",
        body: `Your ${match.type.label} shift ended at ${fmtTimeBKK(match.endsAt.toISOString())}. Clock out if you've finished.`,
        link: "/clock",
        dedupeKey: `clockout:${e.id}`,
      })
    );
  }

  // 3. End-of-day sales reminders: from 00:15 to 05:00 Bangkok, anyone still
  //    clocked in at a shop whose sales for yesterday haven't been logged.
  let salesReminders = 0;
  const bangkokMinutes = (Math.floor(t / 60000) + 7 * 60) % 1440;
  if (bangkokMinutes >= SALES_REMINDER_FROM_MINUTES && bangkokMinutes < SALES_REMINDER_UNTIL_MINUTES) {
    const saleDate = addDays(today, -1);
    const [logRes, branchRes] = await Promise.all([
      admin.from("shop_sales_log").select("branch_id").eq("sale_date", saleDate),
      admin.from("branches").select("id, org_id, name"),
    ]);
    // A missing table (migration not run yet) must not stop the other reminders.
    if (!logRes.error && !branchRes.error) {
      const logged = new Set((logRes.data ?? []).map((r) => r.branch_id as string));
      for (const b of branchRes.data ?? []) {
        if (logged.has(b.id as string)) continue;
        for (const e of entries) {
          if (e.clock_out || e.branch_id !== b.id) continue;
          const user = userByEmployee.get(e.employee_id);
          if (!user) continue;
          salesReminders += 1;
          sends.push(
            notify({
              orgId: b.org_id as string,
              recipientAppUserId: user.id,
              kind: "shift_reminder",
              title: `Log ${b.name} sales`,
              body: `Yesterday's sales aren't logged yet. Enter the Silom totals, count the cash and take a photo of the report.`,
              link: "/clock",
              dedupeKey: `shopsales:${b.id}:${saleDate}`,
            })
          );
        }
      }
    }
  }

  // notify() never throws and skips anything already sent (dedupe key).
  await Promise.all(sends);

  return NextResponse.json({
    ok: true,
    checkedAt: now.toISOString(),
    startReminders,
    clockOutReminders,
    salesReminders,
  });
}
