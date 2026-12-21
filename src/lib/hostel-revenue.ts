import { pmsRevenue, type PmsRevenue } from "@/lib/pms";

/**
 * The hostels in the PMS (by its "prop") and the Work OS shop each one's
 * money is rung through: every hostel payment goes through that shop's Silom.
 */
export const HOSTELS = [
  { prop: "sathorn", branchSlug: "sathorn", name: "Holy Hostel Sathorn" },
  { prop: "s22", branchSlug: "sukhumvit", name: "Holy Hostel Sukhumvit 22" },
] as const;
export type Hostel = (typeof HOSTELS)[number];

/** The hostels a shop view covers ("all" = every hostel). */
export const hostelsFor = (branch: string) => HOSTELS.filter((h) => branch === "all" || h.branchSlug === branch);

const TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; value: HostelRevenueResult }>();

export type HostelRevenueResult = { ok: true; data: PmsRevenue } | { ok: false; error: string };

/**
 * One hostel's room revenue from the PMS for a date range. Kept for 10
 * minutes per range: dashboards load it often and the numbers only change as
 * bookings do. Never throws: an unreachable PMS just means no hostel figures.
 */
export async function loadHostelRevenue(from: string, to: string, prop: string = "sathorn"): Promise<HostelRevenueResult> {
  const key = `${prop}|${from}|${to}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  let value: HostelRevenueResult;
  try {
    const r = await pmsRevenue(from, to, prop);
    value = r.ok ? { ok: true, data: r } : { ok: false, error: r.message };
  } catch {
    value = { ok: false, error: "Couldn't reach the PMS." };
  }
  // Failures are kept for a minute only, so a fixed PMS shows up quickly.
  cache.set(key, { at: value.ok ? Date.now() : Date.now() - TTL_MS + 60_000, value });
  if (cache.size > 50) cache.delete(cache.keys().next().value as string);
  return value;
}

/** Several hostels' figures added together, night by night and channel by channel. */
export function mergeHostelRevenue(list: PmsRevenue[]): PmsRevenue | null {
  if (list.length === 0) return null;
  if (list.length === 1) return list[0];
  const sumKeys = <T extends Record<string, number | undefined>>(a: T, b: T): T =>
    Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, (a[k] ?? 0) + (b[k] ?? 0)])) as T;
  const out: PmsRevenue = JSON.parse(JSON.stringify(list[0]));
  out.prop = list.map((r) => r.prop).join("+");
  for (const r of list.slice(1)) {
    out.units += r.units;
    out.units_by_type = sumKeys(out.units_by_type, r.units_by_type);
    out.totals = sumKeys(out.totals, r.totals);
    for (const [k, c] of Object.entries(r.channels)) {
      const o = out.channels[k];
      out.channels[k] = o
        ? { label: o.label, stays: o.stays + c.stays, nights: o.nights + c.nights, rev: o.rev + c.rev, comm: o.comm + c.comm, actual: o.actual || c.actual }
        : { ...c };
    }
    if (out.arrivals && r.arrivals) out.arrivals = sumKeys(out.arrivals, r.arrivals);
    else out.arrivals = undefined;
    if (out.in_house && r.in_house) out.in_house = sumKeys(out.in_house, r.in_house);
    else out.in_house = undefined;
    const byDate = new Map(r.days.map((d) => [d.date, d]));
    out.days = out.days.map((d) => {
      const x = byDate.get(d.date);
      if (!x) return d;
      return {
        date: d.date,
        sold: d.sold + x.sold,
        soldDorm: d.soldDorm === undefined || x.soldDorm === undefined ? undefined : d.soldDorm + x.soldDorm,
        roomRev: d.roomRev + x.roomRev,
        extras: d.extras + x.extras,
        discounts: d.discounts + x.discounts,
        comm: d.comm + x.comm,
        net: d.net + x.net,
      };
    });
  }
  return out;
}
