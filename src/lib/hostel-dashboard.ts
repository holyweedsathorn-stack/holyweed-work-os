import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, bangkokToday } from "@/lib/types";
import type { PmsRevenue } from "@/lib/pms";
import { HOSTEL_ROOMS } from "@/lib/hostel-rooms";

/**
 * Hostel numbers worked out from the hostel log (Work OS check-ins, plus
 * stays the PMS sync copies in). Each stay is one sellable unit: a private
 * room or one dorm bed. A night counts as occupied from the check-in date up
 * to the night before check-out (the actual check-out, else the expected
 * date, else still in house).
 *
 * Money: only what's taken at the desk (cash, bank transfer) is in the log;
 * booking-site stays are paid out by the site, so they're counted as stays
 * and nights, not baht.
 */

export const PRIVATE_ROOMS = HOSTEL_ROOMS.filter((r) => r.type === "private").length;
export const DORM_BEDS = HOSTEL_ROOMS.filter((r) => r.type === "dorm").reduce((s, r) => s + (r.beds ?? 0), 0);
export const UNITS = PRIVATE_ROOMS + DORM_BEDS;

export const SOURCE_LABEL: Record<string, string> = {
  booking_com: "Booking.com",
  agoda: "Agoda",
  airbnb: "Airbnb",
  hostelworld: "Hostelworld",
  expedia: "Expedia",
  trip_com: "Trip.com",
  direct: "Walk-in / direct",
  other: "Other",
};

type Stay = {
  room_type: "private" | "dorm";
  booking_source: string;
  payment_method: string;
  amount_thb: number | string | null;
  checked_in_at: string;
  checked_out_at: string | null;
  expected_checkout_date: string | null;
};

const bkkDate = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date(iso));
const n = (v: unknown) => Number(v ?? 0);
function days(from: string, to: string) {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Nights a stay covers: check-in date up to (not including) the check-out date. */
function stayNights(s: Stay, today: string) {
  const start = bkkDate(s.checked_in_at);
  let end = s.checked_out_at ? bkkDate(s.checked_out_at) : s.expected_checkout_date && s.expected_checkout_date > today ? s.expected_checkout_date : addDays(today, 1);
  // Same-day check-out still used the bed for a night.
  if (end <= start) end = addDays(start, 1);
  return { start, end };
}

function occupancy(stays: Stay[], from: string, to: string, today: string) {
  const last = to < today ? to : today;
  const list = from <= last ? days(from, last) : [];
  const byDay = new Map(list.map((d) => [d, { priv: 0, dorm: 0 }]));
  for (const s of stays) {
    const { start, end } = stayNights(s, today);
    for (const d of list) {
      if (d >= start && d < end) byDay.get(d)![s.room_type === "private" ? "priv" : "dorm"]++;
    }
  }
  const nights = list.length;
  let priv = 0;
  let dorm = 0;
  for (const v of byDay.values()) {
    priv += Math.min(v.priv, PRIVATE_ROOMS);
    dorm += Math.min(v.dorm, DORM_BEDS);
  }
  return {
    nights,
    byDay: list.map((d) => ({ date: d, pct: (Math.min(byDay.get(d)!.priv, PRIVATE_ROOMS) + Math.min(byDay.get(d)!.dorm, DORM_BEDS)) / UNITS })),
    total: nights ? (priv + dorm) / (nights * UNITS) : 0,
    privatePct: nights ? priv / (nights * PRIVATE_ROOMS) : 0,
    dormPct: nights ? dorm / (nights * DORM_BEDS) : 0,
    unitNights: priv + dorm,
  };
}

/** `branchIds` limits it to those shops' hostels; null = all. */
export async function loadHostelDashboard(admin: SupabaseClient, orgId: string, from: string, to: string, branchIds: string[] | null = null) {
  const today = bangkokToday();
  const span = days(from, to).length;
  const prevFrom = addDays(from, -span);
  const prevTo = addDays(from, -1);
  const fromTs = `${prevFrom}T00:00:00+07:00`;
  const toTs = `${addDays(to, 1)}T00:00:00+07:00`;

  let staysQ = admin
    .from("hostel_stays")
    .select("room_type, booking_source, payment_method, amount_thb, checked_in_at, checked_out_at, expected_checkout_date")
    .eq("org_id", orgId)
    .lt("checked_in_at", toTs)
    .or(`checked_out_at.is.null,checked_out_at.gte.${fromTs}`)
    .limit(5000);
  let extQ = admin
    .from("hostel_stay_extensions")
    .select("amount_thb, payment_method, nights, created_at")
    .eq("org_id", orgId)
    .gte("created_at", `${from}T00:00:00+07:00`)
    .lt("created_at", toTs);
  if (branchIds) {
    staysQ = staysQ.in("branch_id", branchIds);
    extQ = extQ.in("branch_id", branchIds);
  }
  const [{ data: rows, error }, { data: ext }] = await Promise.all([staysQ, extQ]);
  if (error) throw new Error(error.message);
  const stays = (rows ?? []) as Stay[];

  const cur = occupancy(stays, from, to, today);
  const prev = occupancy(stays, prevFrom, prevTo, today);

  // Stays that started in the range.
  const arrivals = stays.filter((s) => {
    const d = bkkDate(s.checked_in_at);
    return d >= from && d <= to;
  });
  const lengths = arrivals.filter((s) => s.checked_out_at || s.expected_checkout_date).map((s) => {
    const { start, end } = stayNights(s, today);
    return Math.round((Date.parse(end) - Date.parse(start)) / 86400000);
  });

  const sources = new Map<string, { stays: number; nights: number }>();
  for (const s of arrivals) {
    const { start, end } = stayNights(s, today);
    const v = sources.get(s.booking_source) ?? { stays: 0, nights: 0 };
    v.stays++;
    v.nights += Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / 86400000));
    sources.set(s.booking_source, v);
  }

  const money = { cash: 0, transfer: 0, ota: 0 };
  for (const s of arrivals) {
    if (s.payment_method === "cash") money.cash += n(s.amount_thb);
    else if (s.payment_method === "bank_transfer") money.transfer += n(s.amount_thb);
    else money.ota++;
  }
  for (const e of (ext ?? []) as { amount_thb: number | null; payment_method: string | null }[]) {
    if (e.payment_method === "cash") money.cash += n(e.amount_thb);
    else if (e.payment_method === "bank_transfer") money.transfer += n(e.amount_thb);
  }

  // Average occupancy per weekday (Mon..Sun).
  const wd = Array.from({ length: 7 }, () => ({ sum: 0, count: 0 }));
  for (const d of cur.byDay) {
    const i = (new Date(`${d.date}T00:00:00Z`).getUTCDay() + 6) % 7;
    wd[i].sum += d.pct;
    wd[i].count++;
  }

  const inHouse = stays.filter((s) => !s.checked_out_at);
  return {
    occupancy: cur,
    prevOccupancy: prev.total,
    arrivals: arrivals.length,
    avgStay: lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : null,
    inHouse: { total: inHouse.length, private: inHouse.filter((s) => s.room_type === "private").length, dorm: inHouse.filter((s) => s.room_type === "dorm").length },
    sources: [...sources.entries()].map(([k, v]) => ({ key: k, label: SOURCE_LABEL[k] ?? k, ...v })).sort((a, b) => b.nights - a.nights),
    money,
    weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, i) => ({ label, pct: wd[i].count ? wd[i].sum / wd[i].count : 0 })),
  };
}

export type HostelView = Pick<Awaited<ReturnType<typeof loadHostelDashboard>>, "occupancy" | "prevOccupancy" | "arrivals" | "avgStay" | "inHouse" | "sources" | "weekdays">;

/**
 * The same dashboard figures worked out from the PMS bookings instead of the
 * Hostel Log, so occupancy follows the booked dates and isn't thrown off by
 * check-ins or check-outs pressed late at the desk. Null when the PMS is an
 * older version without the room-type split.
 */
export function hostelViewFromPms(rev: PmsRevenue, prev: PmsRevenue | null): HostelView | null {
  if (!rev.arrivals || !rev.in_house || rev.days.some((d) => d.soldDorm === undefined)) return null;
  const today = bangkokToday();
  const dormUnits = rev.units_by_type.dorm ?? 0;
  const privUnits = rev.units - dormUnits;
  const occ = (r: PmsRevenue) => {
    const list = r.days.filter((d) => d.date <= today);
    const sold = list.reduce((s, d) => s + d.sold, 0);
    const dorm = list.reduce((s, d) => s + (d.soldDorm ?? 0), 0);
    const n = list.length;
    return {
      nights: n,
      unitNights: sold,
      total: n && r.units ? sold / (n * r.units) : 0,
      privatePct: n && privUnits ? (sold - dorm) / (n * privUnits) : 0,
      dormPct: n && dormUnits ? dorm / (n * dormUnits) : 0,
      byDay: list.map((d) => ({ date: d.date, pct: r.units ? d.sold / r.units : 0 })),
    };
  };
  const cur = occ(rev);
  const wd = Array.from({ length: 7 }, () => ({ sum: 0, count: 0 }));
  for (const d of cur.byDay) {
    const i = (new Date(`${d.date}T00:00:00Z`).getUTCDay() + 6) % 7;
    wd[i].sum += d.pct;
    wd[i].count++;
  }
  return {
    occupancy: cur,
    prevOccupancy: prev ? occ(prev).total : 0,
    arrivals: rev.arrivals.stays,
    avgStay: rev.arrivals.stays ? rev.arrivals.nights / rev.arrivals.stays : null,
    inHouse: { total: rev.in_house.private + rev.in_house.dorm, ...rev.in_house },
    sources: Object.entries(rev.channels)
      .map(([k, c]) => ({ key: k === "walkin" ? "direct" : k, label: c.label, stays: c.stays, nights: c.nights }))
      .sort((a, b) => b.nights - a.nights),
    weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, i) => ({ label, pct: wd[i].count ? wd[i].sum / wd[i].count : 0 })),
  };
}
