import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, bangkokToday } from "@/lib/types";
import { fmtDate } from "@/lib/dates";
import { notifyManagers } from "@/lib/notify";
import { REMIND_DAYS, daysLeft } from "@/lib/compliance";

/**
 * Daily: remind managers about anything at a reminder step (60/30/14/7/1
 * days out), on the expiry day, and weekly after that while it's expired.
 */
export async function sendComplianceReminders(admin: SupabaseClient) {
  const today = bangkokToday();
  const { data, error } = await admin
    .from("compliance_items")
    .select("id, org_id, name, branch_id, employee_id, expires_on, last_reminded_on, branches(name), employees(full_name)")
    .eq("archived", false)
    .lte("expires_on", addDays(today, Math.max(...REMIND_DAYS)));
  if (error) {
    if (error.message.includes("does not exist")) return { sent: 0, note: "migration 0066 not run" };
    throw new Error(error.message);
  }

  let sent = 0;
  for (const it of (data ?? []) as any[]) {
    if (it.last_reminded_on === today) continue;
    const d = daysLeft(it.expires_on, today);
    // Expired: on the day, then once a week until it's renewed or archived.
    if (!(REMIND_DAYS.includes(d) || d === 0 || (d < 0 && -d % 7 === 0))) continue;
    const who = it.employees?.full_name ?? it.branches?.name ?? "Business";
    await notifyManagers({
      orgId: it.org_id,
      kind: "announcement",
      title: d < 0 ? `Expired: ${it.name}` : d === 0 ? `Expires today: ${it.name}` : `${it.name} expires in ${d} day${d === 1 ? "" : "s"}`,
      body: `${who} · expiry ${fmtDate(it.expires_on)}. Renew it, then update the date in Compliance.`,
      link: "/compliance",
    });
    await admin.from("compliance_items").update({ last_reminded_on: today }).eq("id", it.id);
    sent++;
  }
  return { sent };
}
