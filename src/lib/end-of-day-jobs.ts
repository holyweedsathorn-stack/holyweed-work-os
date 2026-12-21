import { createAdminClient } from "@/lib/supabase/admin";
import { bangkokToday } from "@/lib/types";
import { notifyManagers, notifyOnShiftNow } from "@/lib/notify";
import { fetchAll } from "@/lib/fetch-all";

/** Snapshots from the last few days are all kept; older ones are thinned. */
const SNAPSHOT_KEEP_ALL_DAYS = 3;
/** Matches silom-daily: the latest snapshot from 22:00 Bangkok is that day's total. */
const DAY_TOTAL_FROM_HOUR = 22;

/**
 * Thin out old live-sales snapshots. The dashboard only shows the newest
 * one per shop, but silom-daily turns each day's last late-evening snapshot
 * into that day's sales, so that one is kept per shop per day; every other
 * snapshot older than a few days is deleted.
 */
export async function cleanupPosSnapshots(): Promise<{ removed: number }> {
  const admin = createAdminClient();
  const cutoff = new Date(Date.now() - SNAPSHOT_KEEP_ALL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await fetchAll<{ id: string; branch_id: string; captured_at: string }>((from, to) =>
    admin
      .from("pos_live_snapshots")
      .select("id, branch_id, captured_at")
      .lt("captured_at", cutoff)
      .order("captured_at", { ascending: true })
      .order("id")
      .range(from, to)
  );
  if (error) throw new Error(String((error as { message?: string }).message ?? error));

  const keepByDay = new Map<string, string>(); // branch|date -> id of the day's last late-evening snapshot
  for (const r of data) {
    const { date, hour } = bangkokDateHour(r.captured_at);
    if (hour >= DAY_TOTAL_FROM_HOUR) keepByDay.set(`${r.branch_id}|${date}`, r.id);
  }
  const keep = new Set(keepByDay.values());
  const remove = data.filter((r) => !keep.has(r.id)).map((r) => r.id);

  for (let i = 0; i < remove.length; i += 200) {
    const { error: delErr } = await admin.from("pos_live_snapshots").delete().in("id", remove.slice(i, i + 200));
    if (delErr) throw new Error(delErr.message);
  }
  return { removed: remove.length };
}

function bangkokDateHour(iso: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

/**
 * At closing time: any shop without today's end-of-day sales gets a push to
 * whoever is on shift there (or the managers, if nobody is).
 */
export async function remindShopSales(): Promise<{ reminded: string[] }> {
  const admin = createAdminClient();
  const today = bangkokToday();
  const [{ data: branches }, { data: logged }] = await Promise.all([
    admin.from("branches").select("id, org_id, slug, name"),
    admin.from("shop_sales_log").select("branch_id").eq("sale_date", today),
  ]);
  const done = new Set((logged ?? []).map((r) => r.branch_id as string));
  const reminded: string[] = [];

  for (const b of (branches ?? []) as { id: string; org_id: string; slug: string; name: string }[]) {
    if (done.has(b.id)) continue;
    const title = "End-of-day sales not done yet";
    const body = `${b.name}: enter the Silom totals, count the cash and add both photos before you leave.`;
    const { sent } = await notifyOnShiftNow({ orgId: b.org_id, branchSlug: b.slug, title, body, link: "/clock" });
    if (sent === 0) {
      await notifyManagers({ orgId: b.org_id, kind: "shift_reminder", title: `${b.name}: end-of-day sales not done`, body: "Nobody is on shift to remind.", link: "/shop" });
    }
    reminded.push(b.name);
  }
  return { reminded };
}
