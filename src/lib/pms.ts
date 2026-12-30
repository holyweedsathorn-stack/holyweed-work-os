/**
 * Talks to the Holy Hostel PMS (the separate Holy-Hostel app) over its two
 * private endpoints, api/workos/front-desk and api/workos/booking-status.
 *
 * Server-side only: PMS_API_SECRET is the shared secret both apps hold, and
 * it must never reach a browser. Only import this from "use server" files.
 * Without PMS_API_URL / PMS_API_SECRET set, every call returns
 * code "not_configured" and the clock screen falls back to the plain
 * hand-typed check-in form, same as before this existed.
 */

const TIMEOUT_MS = 8000;

export type PmsBooking = {
  id: string;
  ref: string;
  guestName: string;
  guests: number;
  checkIn: string;
  checkOut: string;
  nights: number;
  status: "confirmed" | "checked_in" | "checked_out" | string;
  late: boolean;
  dueOut: boolean;
  channel: string;
  channelLabel: string;
  otaRef: string;
  unit: { id: string; label: string; type: string; group: string; name: string };
  /** Every bed the booking holds (a dorm booking has one per guest), `unit` first. Newer PMS versions only. */
  beds?: { id: string; group: string; name: string }[];
  /** Arrivals only: how many dorm beds checking this booking in takes. Newer PMS versions only. */
  bedsNeeded?: number;
  balance: number;
  notes: string;
  checkedInAt?: string | null;
  checkedOutAt?: string | null;
  /** Which hostel ("sathorn", "s22"). Newer PMS versions only. */
  prop?: string;
};

/** A booking as the sync endpoint returns it: also says which Work OS stay it came from, if any. */
export type PmsSyncBooking = PmsBooking & { workosStayId: string | null };

export type PmsFrontDesk = {
  date: string;
  arrivals: PmsBooking[];
  inHouse: PmsBooking[];
  checkedInToday: PmsBooking[];
};

export type PmsErrorCode =
  | "not_configured"
  | "unreachable"
  | "unauthorized"
  | "not_found"
  | "wrong_status"
  | "early_arrival"
  | "early_departure"
  | "balance_due"
  | "month_closed"
  | "room_taken"
  | "not_enough_beds"
  | "duplicate_guest"
  | "no_unit"
  | "ambiguous_unit"
  | "bad_request"
  | "income_collected"
  | "pms_error";

export type PmsResult<T> = ({ ok: true } & T) | { ok: false; code: PmsErrorCode; message: string; balance?: number; amount?: number };

const MESSAGES: Partial<Record<PmsErrorCode, string>> = {
  not_configured: "The PMS link isn't set up.",
  unreachable: "Couldn't reach the PMS.",
  unauthorized: "The PMS refused the connection (check PMS_API_SECRET).",
  pms_error: "The PMS had a problem.",
};

/**
 * Read-only figures (revenue, receivables) can be a few minutes old. Each
 * answer is kept in Vercel's data cache, shared by every server instance:
 * reading them makes the PMS load all its bookings, and doing that on every
 * page load was a large share of the Supabase free plan's traffic.
 */
const READ_CACHE_SECONDS = 15 * 60;

async function call<T>(path: string, init?: RequestInit, opts: { cacheSeconds?: number } = {}): Promise<PmsResult<T>> {
  const base = process.env.PMS_API_URL;
  const secret = process.env.PMS_API_SECRET;
  if (!base || !secret) return { ok: false, code: "not_configured", message: MESSAGES.not_configured! };

  let res: Response;
  try {
    res = await fetch(base.replace(/\/+$/, "") + path, {
      ...init,
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      ...(opts.cacheSeconds ? { next: { revalidate: opts.cacheSeconds } } : { cache: "no-store" as const }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { ok: false, code: "unreachable", message: MESSAGES.unreachable! };
  }

  const body = (await res.json().catch(() => null)) as
    | ({ ok: boolean; code?: PmsErrorCode; message?: string; balance?: number; amount?: number } & T)
    | null;
  if (body?.ok) return body as { ok: true } & T;
  // No such endpoint at all (not a "booking not found" answer, which comes with a JSON body):
  // the PMS site is older than this Work OS and needs its latest version deployed.
  if (res.status === 404 && !body?.code) {
    return { ok: false, code: "pms_error", message: `The PMS doesn't have ${path} yet. Its latest update needs to be merged and deployed.` };
  }
  const code: PmsErrorCode = body?.code ?? (res.status === 401 ? "unauthorized" : "pms_error");
  return { ok: false, code, message: body?.message || MESSAGES[code] || MESSAGES.pms_error!, balance: body?.balance, amount: body?.amount };
}

/** Today's arrivals (incl. late ones) and in-house guests, as the PMS sees them. */
export function pmsFrontDesk(prop = "sathorn"): Promise<PmsResult<PmsFrontDesk>> {
  return call<PmsFrontDesk>(`/api/workos/front-desk?prop=${encodeURIComponent(prop)}`);
}

/**
 * Mark a PMS booking checked in or out. Safe to repeat: a booking already
 * in that state comes back ok with `already: true`. Checking out a guest
 * who still owes money fails with "balance_due" unless allowBalance is set,
 * and one leaving before their booked date with "early_departure" unless
 * allowEarly is set (the price stays; the room or bed is free from today).
 * Checking in to a dorm takes one free bed per guest (`guests`), starting
 * with the bed given, all in the same dorm.
 */
export function pmsSetStatus(input: {
  bookingId: string;
  action: "check_in" | "check_out" | "undo_check_in";
  staffName: string;
  allowBalance?: boolean;
  allowEarly?: boolean;
  guests?: number;
  roomNumber?: string;
  bedNumber?: string | null;
}): Promise<PmsResult<{ already?: boolean; booking: PmsBooking }>> {
  return call("/api/workos/booking-status", { method: "POST", body: JSON.stringify(input) });
}

/**
 * What the hostel log needs to match the PMS: every guest checked in now,
 * guests checked out in the last few days, and the current state of each
 * booking in `ids` (the ones already on the log), whatever their status --
 * for every hostel in `props`.
 */
export function pmsSync(ids: string[], props: string[]): Promise<PmsResult<{ date: string; bookings: PmsSyncBooking[] }>> {
  return call("/api/workos/sync", { method: "POST", body: JSON.stringify({ ids, props }) });
}

/**
 * Move a PMS booking's check-out date ("Extend" on the log), adding the
 * extension payment, if any, as "to collect". Refused with "room_taken"
 * when someone else has the room in the new nights.
 */
export function pmsExtend(input: {
  bookingId: string;
  checkOut: string;
  amountThb: number | null;
  paymentMethod: string | null;
  staffName: string;
}): Promise<PmsResult<{ already?: boolean; booking: PmsBooking }>> {
  return call("/api/workos/extend", { method: "POST", body: JSON.stringify(input) });
}

/**
 * Cancel a PMS booking ("Cancel booking" on the log), exactly like the PMS's own Cancel booking.
 * If money was already collected it fails with "income_collected" (amount) unless allowIncome is set.
 */
export function pmsCancel(input: {
  bookingId: string;
  reason: string;
  staffName: string;
  allowIncome?: boolean;
}): Promise<PmsResult<{ already?: boolean; booking: PmsBooking; incomeRemoved?: number }>> {
  return call("/api/workos/cancel", { method: "POST", body: JSON.stringify(input) });
}

/** Current PMS status of these bookings ("cancelled", "checked_in", ...). Bookings the PMS doesn't have are left out. */
export function pmsBookingStatuses(ids: string[]): Promise<PmsResult<{ statuses: Record<string, string> }>> {
  return call("/api/workos/booking-statuses", { method: "POST", body: JSON.stringify({ ids }) });
}

/**
 * A guest checked in here by hand: the PMS checks in the booking it
 * already has for them (same OTA number, or same name arriving now), or
 * creates one, already checked in. Keyed by the Work OS stay id, so
 * sending the same stay again never creates a second booking. Refuses
 * with "room_taken" when that room/bed is booked in the PMS. `prop` is the
 * hostel the guest is in ("sathorn", "s22"): room numbers repeat between them.
 */
export function pmsWalkIn(input: {
  stayId: string;
  prop: string;
  guestName: string | null;
  /** Dorms: one bed is taken per guest. */
  guests?: number;
  roomNumber: string;
  bedNumber: string | null;
  checkIn: string;
  checkOut: string | null;
  bookingSource: string;
  paymentMethod: string;
  amountThb: number | null;
  otaRef?: string | null;
  notes: string | null;
  staffName: string;
}): Promise<PmsResult<{ created?: boolean; linked?: boolean; already?: boolean; booking: PmsBooking }>> {
  return call("/api/workos/walk-in", { method: "POST", body: JSON.stringify(input) });
}

export type PmsRevenueDay = { date: string; sold: number; soldDorm?: number; roomRev: number; extras: number; discounts: number; comm: number; net: number };
export type PmsRevenue = {
  prop: string;
  from: string;
  to: string;
  units: number;
  units_by_type: Record<string, number>;
  totals: { sold: number; avail: number; roomRev: number; extras: number; discounts: number; comm: number; net: number };
  channels: Record<string, { label: string; stays: number; nights: number; rev: number; comm: number; actual: boolean }>;
  /** Newer PMS versions only. */
  arrivals?: { stays: number; nights: number };
  in_house?: { private: number; dorm: number };
  days: PmsRevenueDay[];
};

/**
 * Room revenue earned per night (nights stayed), by channel, with OTA
 * commission taken off: the real fee where the booking has one, an OTA
 * invoice for full months, else the PMS's commission % for that channel.
 */
export function pmsRevenue(from: string, to: string, prop = "sathorn"): Promise<PmsResult<PmsRevenue>> {
  return call(`/api/workos/revenue?from=${from}&to=${to}&prop=${encodeURIComponent(prop)}`, undefined, { cacheSeconds: READ_CACHE_SECONDS });
}

export type PmsReceivables = {
  prop: string;
  date: string;
  /** "OTA Collected" payments still waiting for the booking site's payout, per channel. */
  ota: Record<string, { label: string; total: number; old: number; stays: number; oldest: string | null }>;
  /** Cash / PromptPay guests still owe at the desk. */
  desk: { total: number; stays: number };
};

/** Money the hostel is still waiting for: OTA payouts and guests' unpaid balances (stays already started). */
export function pmsReceivables(prop = "sathorn"): Promise<PmsResult<PmsReceivables>> {
  return call<PmsReceivables>(`/api/workos/receivables?prop=${encodeURIComponent(prop)}`, undefined, { cacheSeconds: READ_CACHE_SECONDS });
}
