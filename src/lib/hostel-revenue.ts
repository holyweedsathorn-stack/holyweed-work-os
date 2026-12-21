import { pmsRevenue, type PmsRevenue } from "@/lib/pms";

/** The Work OS shop the hostel's money belongs to. */
export const HOSTEL_BRANCH_SLUG = "sathorn";

const TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; value: HostelRevenueResult }>();

export type HostelRevenueResult = { ok: true; data: PmsRevenue } | { ok: false; error: string };

/**
 * Hostel room revenue from the PMS for a date range. Kept for 10 minutes
 * per range: dashboards load it often and the numbers only change as
 * bookings do. Never throws: an unreachable PMS just means no hostel figures.
 */
export async function loadHostelRevenue(from: string, to: string): Promise<HostelRevenueResult> {
  const key = `${from}|${to}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  let value: HostelRevenueResult;
  try {
    const r = await pmsRevenue(from, to);
    value = r.ok ? { ok: true, data: r } : { ok: false, error: r.message };
  } catch {
    value = { ok: false, error: "Couldn't reach the PMS." };
  }
  // Failures are kept for a minute only, so a fixed PMS shows up quickly.
  cache.set(key, { at: value.ok ? Date.now() : Date.now() - TTL_MS + 60_000, value });
  if (cache.size > 50) cache.delete(cache.keys().next().value as string);
  return value;
}
